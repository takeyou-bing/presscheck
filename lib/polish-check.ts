import { getCriteriaFor, type ReviewIndustry } from "./criteria-data";
import { PLACEHOLDER } from "./revise";
import { findCandidates } from "./rules";

/**
 * 다듬은 초안의 코드 검증. AI가 문장만 다듬었는지, 내용을 바꾸거나 위험 표현을 되살리지 않았는지 확인한다.
 * 하나라도 걸리면 다듬은 초안을 쓰지 않고 기존 수정 초안을 그대로 둔다.
 */

export const POLISH_LENGTH_RANGE = { min: 0.75, max: 1.15 } as const;

/** 공백을 하나로 모으고 둥근 따옴표를 곧은 따옴표로 바꿔 비교한다 */
export function normalizeForCompare(s: string): string {
  return s
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/** 숫자 토큰 (쉼표 제거). 예: "3만 5,400원" → ["3", "5400"] */
export function extractNumbers(s: string): string[] {
  return (s.match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) => n.replace(/,/g, ""));
}

/** 따옴표 안 문구 */
export function extractQuoted(s: string): string[] {
  const t = normalizeForCompare(s);
  const out: string[] = [];
  for (const m of t.matchAll(/"([^"]+)"|'([^']+)'/g)) out.push((m[1] ?? m[2]).trim());
  return out.filter(Boolean);
}

function countBy<T>(xs: T[], key: (x: T) => string): Map<string, number> {
  const m = new Map<string, number>();
  for (const x of xs) m.set(key(x), (m.get(key(x)) ?? 0) + 1);
  return m;
}

export type PolishCheckInput = {
  industry: ReviewIndustry;
  draft: string;
  polished: string;
  /** 그대로 남아 있어야 하는 확인 사항 문장 */
  checkItems: string[];
};

/** 문제가 없으면 빈 배열, 있으면 이유 목록 */
export function checkPolished({ industry, draft, polished, checkItems }: PolishCheckInput): string[] {
  const reasons: string[] = [];
  if (!polished.trim()) return ["다듬은 초안이 비어 있습니다."];

  // 1. 길이: 내용을 지어내거나 크게 빼지 않았는지
  const ratio = polished.length / Math.max(1, draft.length);
  if (ratio < POLISH_LENGTH_RANGE.min || ratio > POLISH_LENGTH_RANGE.max) {
    reasons.push(`길이가 수정 초안의 ${Math.round(ratio * 100)}%로 달라졌습니다 (허용 ${POLISH_LENGTH_RANGE.min * 100}~${POLISH_LENGTH_RANGE.max * 100}%).`);
  }

  // 2. 금지어: 수정 초안보다 늘어난 금지어 후보가 있으면 안 된다
  const criteria = getCriteriaFor(industry);
  const key = (c: { criterion_id: string; pattern: string }) => `${c.criterion_id}\u0000${c.pattern}`;
  const before = countBy(findCandidates(draft, criteria), key);
  const added = new Set<string>();
  for (const c of findCandidates(polished, criteria)) {
    const k = key(c);
    const left = before.get(k) ?? 0;
    if (left > 0) before.set(k, left - 1);
    else added.add(`'${c.word}'(${c.criterion_id})`);
  }
  if (added.size) reasons.push(`수정 초안에 없던 금지어가 생겼습니다: ${[...added].join(", ")}`);

  // 3. 숫자: 수정 초안에 없던 숫자가 생기면 안 된다 (원문에서 지운 수치가 되살아나는 것 포함)
  const draftNumbers = new Set(extractNumbers(draft));
  const newNumbers = [...new Set(extractNumbers(polished).filter((n) => !draftNumbers.has(n)))];
  if (newNumbers.length) reasons.push(`수정 초안에 없던 숫자가 생겼습니다: ${newNumbers.join(", ")}`);

  // 4. 따옴표 안 문구: 수정 초안에 글자 그대로 있어야 한다
  const draftNorm = normalizeForCompare(draft);
  const changedQuotes = extractQuoted(polished).filter((q) => !draftNorm.includes(q));
  if (changedQuotes.length) {
    reasons.push(`따옴표 안 문구가 바뀌었습니다: ${changedQuotes.map((q) => `"${q}"`).join(", ")}`);
  }

  // 5. 자리표시자
  const draftPlaceholders = new Set(draft.match(PLACEHOLDER) ?? []);
  const newPlaceholders = (polished.match(PLACEHOLDER) ?? []).filter((p) => !draftPlaceholders.has(p));
  if (newPlaceholders.length) reasons.push(`자리표시자가 들어갔습니다: ${newPlaceholders.join(", ")}`);

  // 6. 확인 사항 문장은 그대로 남아 있어야 한다
  const polishedNorm = normalizeForCompare(polished);
  const lost = checkItems.filter((q) => q.trim() && !polishedNorm.includes(normalizeForCompare(q)));
  if (lost.length) reasons.push(`확인 사항 문장 ${lost.length}개가 바뀌거나 빠졌습니다.`);

  return reasons;
}
