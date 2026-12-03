import type { CriterionItem } from "./criteria";

/**
 * 금지어(patterns) 1차 검사.
 *
 * 여기서 나오는 결과는 위반 "후보"일 뿐이다. 같은 단어라도 문맥·예외에 따라 문제가 아닐 수 있으므로
 * 최종 판단은 다음 단계의 AI 검수(lib/review.ts)가 한다. 그래서 반환 타입을 RuleCandidate로 두고
 * status를 "candidate"로 고정해, 확정된 지적(finding)과 섞이지 않게 한다.
 */
export type RuleCandidate = {
  /** 확정 아님. AI 검수에서 문맥을 보고 채택하거나 버린다. */
  readonly status: "candidate";
  readonly source: "rule";
  criterion_id: string;
  /** 일치시킨 기준표 patterns 원문 */
  pattern: string;
  /** 보도자료에서 실제로 일치한 구절 (text.slice(start, end)) */
  match: string;
  /** 원문 기준 위치, end는 포함하지 않음 */
  start: number;
  end: number;
  /** 일치 구절이 들어 있는 어절 전체 (조사·어미 포함, 예: "치료를") */
  word: string;
};

/** 정규식 특수문자 이스케이프 */
export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * pattern을 정규식으로 바꾼다.
 * - 띄어쓰기: 패턴의 공백을 없애고 글자 사이에 공백이 있어도 없어도 일치하게 한다 ("의사 추천" ↔ "의사추천").
 * - 조사·어미 변형: 부분 문자열로 찾으므로 "치료"는 "치료를", "치료하는"에도 걸린다.
 * - 영문은 대소문자를 구분하지 않는다 ("No.1" ↔ "no.1").
 */
export function patternToRegExp(pattern: string): RegExp {
  const chars = [...pattern.replace(/\s+/g, "")];
  return new RegExp(chars.map(escapeRegExp).join("\\s*"), "giu");
}

const WORD_BREAK = /[\s.,!?;:"'“”‘’()[\]{}<>「」『』·…~]/u;

/** start~end를 감싸는 어절 범위 */
function wordAround(text: string, start: number, end: number): string {
  let s = start;
  let e = end;
  while (s > 0 && !WORD_BREAK.test(text[s - 1])) s--;
  while (e < text.length && !WORD_BREAK.test(text[e])) e++;
  return text.slice(s, e);
}

/**
 * 기준 항목들의 patterns로 보도자료를 검사해 후보를 반환한다.
 * 같은 기준 안에서 겹치는 일치는 가장 긴 것 하나만 남긴다 (예: "체험"과 "체험담").
 * 서로 다른 기준이 같은 구절에 걸리면 각각 남긴다. 결과는 위치 순으로 정렬한다.
 */
export function findCandidates(text: string, items: CriterionItem[]): RuleCandidate[] {
  const out: RuleCandidate[] = [];
  for (const item of items) {
    const hits: RuleCandidate[] = [];
    for (const pattern of item.patterns) {
      const re = patternToRegExp(pattern);
      for (const m of text.matchAll(re)) {
        if (!m[0]) continue;
        const start = m.index;
        const end = start + m[0].length;
        hits.push({
          status: "candidate",
          source: "rule",
          criterion_id: item.id,
          pattern,
          match: m[0],
          start,
          end,
          word: wordAround(text, start, end),
        });
      }
    }
    // 긴 일치 우선, 같은 기준 안에서 겹치면 버린다
    hits.sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start);
    const kept: RuleCandidate[] = [];
    for (const h of hits) {
      if (!kept.some((k) => h.start < k.end && k.start < h.end)) kept.push(h);
    }
    out.push(...kept);
  }
  return out.sort((a, b) => a.start - b.start || a.end - b.end || a.criterion_id.localeCompare(b.criterion_id));
}
