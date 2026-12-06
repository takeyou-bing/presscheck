import type { CriterionItem, Risk, SourceType } from "./criteria";
import { getCriteriaFor, type ReviewIndustry } from "./criteria-data";
import type { ReviewCheck, ReviewFinding } from "./review-prompt";
import { PLACEHOLDER } from "./revise";
import { escapeRegExp, type RuleCandidate } from "./rules";

/**
 * AI 검수 결과 사후 검증 (CLAUDE.md 규칙 3).
 * 1) criterion_id가 선택 업종·공통 기준표에 없으면 뺀다. related_criterion_ids(같은 구절이 함께 해당하는 기준)도
 *    기준표에 없는 id와 대표 기준과 같은 id는 지운다.
 * 2) quote가 원문에 없으면 뺀다. 띄어쓰기·줄바꿈 차이는 허용하고, 위치는 원문 기준으로 다시 잡는다.
 * 3) 위치가 겹치는 AI 결과는 하나로 합친다 (위험도가 높은 것, 같으면 긴 구절을 남김).
 * 4) 금지어 후보와 합친다. AI 결과와 겹친 후보는 그 결과의 출처에 rule로 붙이고,
 *    겹치지 않은 후보는 AI가 문제없다고 본 것이므로 최종 결과에서 빼고 dismissed_candidates로 남긴다.
 * 5) "근거가 있을 때" 수정안은 자리표시자가 들어 있거나 비어 있으면 뺀다.
 *    근거와 상관없이 금지되는 기준(NO_SUBSTANTIATION)에 걸린 지적이면 AI가 줬어도 뺀다.
 * 6) 보도자료 전체 확인 사항(checks)도 기준 id를 검증하고, 같은 기준은 하나로 합친다.
 * AI를 다시 부르지 않는다.
 */

export type FindingSource = "rule" | "ai";

export type VerifiedFinding = {
  /** 화면에서 카드 이동용 id (F1, F2 …, 원문 위치 순) */
  id: string;
  criterion_id: string;
  category: string;
  legal_basis: string;
  source_type: SourceType;
  source_id: string;
  risk: Risk;
  /** 원문에서 실제로 잘라낸 구절 (text.slice(start, end)) */
  quote: string;
  start: number;
  end: number;
  reason: string;
  /** 근거 자료가 없을 때의 수정안 (수정 초안 기본값) */
  suggestion: string;
  /** 근거 자료가 있을 때의 안. 사실 여부에 따라 판단이 갈리는 지적만 있다. */
  if_substantiated: { evidence: string; suggestion: string } | null;
  explanation: string;
  /** 문맥 판단(ai)은 항상, 같은 위치를 금지어 검사도 찾았으면 rule도 붙는다 */
  sources: FindingSource[];
  /** 이 위치에서 걸린 금지어 후보 */
  rule_matches: { criterion_id: string; match: string }[];
  /** 이 구절이 함께 해당하는 다른 기준 id (AI가 함께 든 기준 + 같은 위치에 겹쳐서 합쳐진 다른 지적의 기준) */
  related_criterion_ids: string[];
};

export type RemovedFinding = {
  criterion_id: string;
  quote: string;
  reason: "unknown_criterion" | "quote_not_found";
};

/** 보도자료 전체에 대한 확인 사항 (원문 인용 없음) */
export type VerifiedCheck = {
  /** 화면 표시용 id (C1, C2 …) */
  id: string;
  criterion_id: string;
  category: string;
  legal_basis: string;
  source_type: SourceType;
  source_id: string;
  reason: string;
  what_to_check: string;
};

export type VerifyResult = {
  findings: VerifiedFinding[];
  checks: VerifiedCheck[];
  /** AI가 문제없다고 본 금지어 후보 (근거 패널용) */
  dismissed_candidates: RuleCandidate[];
  /** 사후 검증으로 뺀 AI 결과 (확인 사항 포함, 확인 사항은 quote가 빈 문자열) */
  removed: { count: number; items: RemovedFinding[] };
  /** 위치가 겹쳐 하나로 합친 AI 결과 수 */
  merged_count: number;
};

const RISK_RANK: Record<Risk, number> = { high: 3, medium: 2, review: 1 };

/**
 * 근거 자료가 있어도 쓸 수 없는 표현을 다루는 기준. 이 기준에 걸린 지적에는 "근거 자료가 있으면" 안을 주지 않는다.
 * 프롬프트 규칙 7도 같은 내용을 요구하지만, AI 출력에만 맡기지 않고 코드로 막는다 (CLAUDE.md 규칙 3).
 * 기준표(data/criteria)는 바꾸지 않고 여기서 관리한다. 목록은 2026-12-06 사용자 확인.
 * 인정·심사를 받으면 쓸 수 있는 경우가 있는 FOOD-04, COS-02는 넣지 않았다.
 */
export const NO_SUBSTANTIATION: ReadonlySet<string> = new Set([
  "COMMON-04", // 비방
  "FOOD-01", // 질병 예방·치료 효능
  "FOOD-02", // 의약품으로 오인
  "FOOD-05", // 의사·약사 등 전문가 추천·보증
  "FOOD-06", // 체험기·감사장
  "COS-01", // 의약품으로 오인 (질병 진단·치료·예방)
  "COS-05", // 의사·약사·의료기관 등의 추천·보증
  "MED-02", // 환자 치료경험담
  "MED-04", // 다른 의료인·의료기관 비방
  "MED-10", // 전문의약품 대중 광고
  "MED-11", // 의약품 전문가 보증·효능 암시 기사
]);

/**
 * quote를 원문에서 찾는다. 먼저 글자 그대로 찾고, 없으면 공백 차이를 허용해 찾는다.
 * 이미 쓴 위치(used)와 겹치지 않는 첫 위치를 돌려준다.
 */
export function locateQuote(
  text: string,
  quote: string,
  used: { start: number; end: number }[] = [],
): { start: number; end: number } | null {
  const free = (s: number, e: number) => !used.some((u) => s < u.end && u.start < e);
  const q = quote.trim();
  if (!q) return null;

  let from = 0;
  for (let i = text.indexOf(q, from); i !== -1; i = text.indexOf(q, from)) {
    if (free(i, i + q.length)) return { start: i, end: i + q.length };
    from = i + 1;
  }

  const chars = [...q.replace(/\s+/g, "")];
  if (!chars.length) return null;
  const re = new RegExp(chars.map(escapeRegExp).join("\\s*"), "gu");
  for (const m of text.matchAll(re)) {
    if (free(m.index, m.index + m[0].length)) return { start: m.index, end: m.index + m[0].length };
  }
  return null;
}

export type VerifyInput = {
  text: string;
  industry: ReviewIndustry;
  findings: ReviewFinding[];
  /** 보도자료 전체 확인 사항 (없으면 빈 배열로 본다) */
  checks?: ReviewCheck[];
  candidates: RuleCandidate[];
};

/** 근거가 있을 때의 안: 비었거나 자리표시자가 새로 들어 있으면 쓰지 않는다 */
function cleanSubstantiated(
  quote: string,
  v: ReviewFinding["if_substantiated"] | undefined,
): VerifiedFinding["if_substantiated"] {
  if (!v || !v.evidence.trim()) return null;
  const inQuote = new Set(quote.match(PLACEHOLDER) ?? []);
  if ((v.suggestion.match(PLACEHOLDER) ?? []).some((p) => !inQuote.has(p))) return null;
  return { evidence: v.evidence.trim(), suggestion: v.suggestion };
}

export function verifyFindings({ text, industry, findings, checks = [], candidates }: VerifyInput): VerifyResult {
  const items = new Map<string, CriterionItem>(getCriteriaFor(industry).map((i) => [i.id, i]));
  const removed: RemovedFinding[] = [];

  // 1)·2) 기준 id와 인용 검증
  type Located = ReviewFinding & { start: number; end: number; item: CriterionItem; related: string[] };
  const located: Located[] = [];
  // 인용 문구(공백 무시)별로 이미 배정한 위치
  const placed = new Map<string, { start: number; end: number }[]>();
  for (const f of findings) {
    const item = items.get(f.criterion_id.trim());
    if (!item) {
      removed.push({ criterion_id: f.criterion_id, quote: f.quote, reason: "unknown_criterion" });
      continue;
    }
    // 같은 문구를 인용한 지적이 여럿이면 원문에서 그 문구가 나오는 다음 위치에 차례로 배정한다
    // (제목과 본문에 같은 표현이 있을 때 둘 다 표시·수정되도록). 남은 위치가 없으면 같은 자리로 보고 3)에서 합친다.
    const key = f.quote.replace(/\s+/g, "");
    const prev = placed.get(key) ?? [];
    const pos = locateQuote(text, f.quote, prev) ?? locateQuote(text, f.quote);
    if (!pos) {
      removed.push({ criterion_id: f.criterion_id, quote: f.quote, reason: "quote_not_found" });
      continue;
    }
    placed.set(key, [...prev, pos]);
    // 함께 든 기준은 기준표에 있는 것만 남긴다 (대표 기준 하나로 지적은 유효하므로 지적 자체는 빼지 않음)
    const related = (f.related_criterion_ids ?? []).map((id) => id.trim()).filter((id) => items.has(id) && id !== item.id);
    located.push({ ...f, criterion_id: item.id, ...pos, item, related });
  }

  // 3) 겹치는 AI 결과를 묶는다 (위치 순으로 훑으며 겹치면 같은 묶음)
  located.sort((a, b) => a.start - b.start || b.end - a.end);
  const clusters: Located[][] = [];
  let clusterEnd = -1;
  for (const f of located) {
    if (clusters.length && f.start < clusterEnd) {
      clusters[clusters.length - 1].push(f);
      clusterEnd = Math.max(clusterEnd, f.end);
    } else {
      clusters.push([f]);
      clusterEnd = f.end;
    }
  }

  // 4) 금지어 후보와 합치기
  const confirmed = new Set<RuleCandidate>();
  let merged_count = 0;
  const verified: VerifiedFinding[] = clusters.map((cluster, idx) => {
    const winner = [...cluster].sort(
      (a, b) => RISK_RANK[b.risk] - RISK_RANK[a.risk] || b.end - b.start - (a.end - a.start) || a.start - b.start,
    )[0];
    merged_count += cluster.length - 1;
    const allIds = [...new Set([winner.criterion_id, ...cluster.flatMap((f) => [f.criterion_id, ...f.related])])];
    const related = allIds.filter((id) => id !== winner.criterion_id);
    const matches = candidates.filter((c) => cluster.some((f) => c.start < f.end && f.start < c.end));
    matches.forEach((c) => confirmed.add(c));
    return {
      id: `F${idx + 1}`,
      criterion_id: winner.criterion_id,
      category: winner.item.category,
      legal_basis: winner.item.legal_basis,
      source_type: winner.item.source_type,
      source_id: winner.item.source_id,
      risk: winner.risk,
      quote: text.slice(winner.start, winner.end),
      start: winner.start,
      end: winner.end,
      reason: winner.reason,
      suggestion: winner.suggestion,
      // 같은 자리에 금지 기준이 하나라도 걸려 있으면(함께 든 기준 포함) 근거가 있어도 쓸 수 없다
      if_substantiated: allIds.some((id) => NO_SUBSTANTIATION.has(id))
        ? null
        : cleanSubstantiated(text.slice(winner.start, winner.end), winner.if_substantiated),
      explanation: winner.explanation,
      sources: matches.length ? ["ai", "rule"] : ["ai"],
      rule_matches: matches.map((c) => ({ criterion_id: c.criterion_id, match: c.match })),
      related_criterion_ids: related,
    };
  });

  // 6) 확인 사항: 기준 id 검증, 같은 기준은 처음 것만
  const seen = new Set<string>();
  const verifiedChecks: VerifiedCheck[] = [];
  for (const c of checks) {
    const item = items.get(c.criterion_id.trim());
    if (!item) {
      removed.push({ criterion_id: c.criterion_id, quote: "", reason: "unknown_criterion" });
      continue;
    }
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    verifiedChecks.push({
      id: `C${verifiedChecks.length + 1}`,
      criterion_id: item.id,
      category: item.category,
      legal_basis: item.legal_basis,
      source_type: item.source_type,
      source_id: item.source_id,
      reason: c.reason,
      what_to_check: c.what_to_check,
    });
  }

  return {
    findings: verified,
    checks: verifiedChecks,
    dismissed_candidates: candidates.filter((c) => !confirmed.has(c)),
    removed: { count: removed.length, items: removed },
    merged_count,
  };
}
