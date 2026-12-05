/**
 * 수정본 만들기. 검증된 지적의 원문 위치(start, end)를 뒤에서부터 수정안으로 바꾼다.
 * 뒤에서부터 바꾸므로 앞쪽 위치가 밀리지 않는다. AI를 다시 부르지 않는다.
 * 배포할 수 없는 수정안(원문과 같음 = 확인만 필요, 자리표시자 포함)은 반영하지 않고 held로 돌려준다.
 */

export type Replacement = { start: number; end: number; suggestion: string; id?: string };

export type HoldReason = "unchanged" | "placeholder";

export type ReviseResult = {
  revised_text: string;
  /** 바꾼 건수 */
  applied: number;
  /** 위치가 잘못됐거나 앞서 바꾼 범위와 겹쳐 건너뛴 건수 */
  skipped: number;
  /** 수정본에 넣지 않은 확인 사항 (원문 순서) */
  held: { id?: string; reason: HoldReason }[];
};

/** 자리표시자: [ ], 【 】, ○○ — 원문에 없던 것이 수정안에 들어가면 배포할 수 없는 문구로 본다 */
export const PLACEHOLDER = /\[[^\]\n]*\]|【[^】\n]*】|○○/g;

function holdReason(original: string, suggestion: string): HoldReason | null {
  if (suggestion.trim() === original.trim()) return "unchanged";
  const inOriginal = new Set(original.match(PLACEHOLDER) ?? []);
  if ((suggestion.match(PLACEHOLDER) ?? []).some((p) => !inOriginal.has(p))) return "placeholder";
  return null;
}

const HSPACE = /[ \t 　]/;

/**
 * 수정안이 비어 있으면(= 삭제) 지운 자리에 공백이 겹쳐 남지 않도록 범위를 넓힌다.
 * - 앞이 줄 시작이거나 공백이면 뒤따르는 공백을 함께 지운다. ("…다. [삭제] 다음" → "…다. 다음")
 * - 그렇지 않고 뒤가 줄 끝이면 앞쪽 공백을 함께 지운다.   ("…다. [삭제]\n" → "…다.\n")
 */
function widenDeletion(text: string, start: number, end: number): { start: number; end: number } {
  const isLineEnd = (i: number) => i === text.length || text[i] === "\n" || text[i] === "\r";
  let s = start;
  let e = end;
  // 뒤 공백: 앞이 줄 시작이거나 공백이면 함께 지운다
  if (s === 0 || /\s/.test(text[s - 1])) {
    while (e < text.length && HSPACE.test(text[e])) e++;
  }
  // 앞 공백: 지운 뒤가 줄 끝이면 함께 지운다
  if (isLineEnd(e)) {
    while (s > 0 && HSPACE.test(text[s - 1])) s--;
  }
  // 줄(문단) 전체를 지우면 빈 줄이 겹쳐 남지 않도록 뒤의 줄바꿈을, 마지막 줄이면 앞의 줄바꿈을 함께 지운다
  const isLineStart = (i: number) => i === 0 || text[i - 1] === "\n" || text[i - 1] === "\r";
  if (isLineStart(s) && isLineEnd(e)) {
    if (e < text.length) {
      while (e < text.length && /\s/.test(text[e])) e++;
    } else {
      while (s > 0 && /\s/.test(text[s - 1])) s--;
    }
  }
  return { start: s, end: e };
}

export function reviseText(text: string, replacements: Replacement[]): ReviseResult {
  const sorted = [...replacements].sort((a, b) => b.start - a.start || b.end - a.end);
  let out = text;
  let applied = 0;
  let skipped = 0;
  const held: ReviseResult["held"] = [];
  let limit = text.length; // 이미 바꾼 범위의 시작 위치. 이보다 뒤로 넘어가면 겹침
  for (const r of sorted) {
    const valid =
      Number.isInteger(r.start) && Number.isInteger(r.end) && 0 <= r.start && r.start <= r.end && r.end <= text.length;
    if (!valid || r.end > limit) {
      skipped++;
      continue;
    }
    const hold = holdReason(text.slice(r.start, r.end), r.suggestion);
    if (hold) {
      held.unshift({ id: r.id, reason: hold });
      continue;
    }
    // 삭제 범위는 지금까지 고친 글(out) 기준으로 넓힌다. 뒤쪽 문장이 이미 지워졌으면
    // 그 결과까지 보고 공백·빈 줄을 정리해야 연속 삭제에서도 공백이 남지 않는다. (넓히는 범위는 공백뿐)
    const isDeletion = r.suggestion.trim() === "";
    const span = isDeletion ? widenDeletion(out, r.start, r.end) : r;
    const end = span.end;
    // 수정안 앞뒤 공백이 원문의 공백(또는 줄 시작·끝)과 겹치면 수정안 쪽 공백을 뺀다
    let suggestion = isDeletion ? "" : r.suggestion;
    if (suggestion) {
      const after = out[end];
      if (after === undefined || after === "\n" || after === "\r" || HSPACE.test(after)) suggestion = suggestion.replace(/[ \t 　]+$/, "");
      const before = out[span.start - 1];
      if (before === undefined || before === "\n" || before === "\r" || HSPACE.test(before)) suggestion = suggestion.replace(/^[ \t 　]+/, "");
    }
    out = out.slice(0, span.start) + suggestion + out.slice(end);
    limit = span.start;
    applied++;
  }
  return { revised_text: out, applied, skipped, held };
}

// ---------- 따옴표 짝 확인 ----------

const count = (s: string, ch: string) => s.split(ch).length - 1;

/** 한 줄 안에서 따옴표 짝이 맞지 않는지 (곧은 따옴표는 홀수, 둥근 따옴표는 여는·닫는 수가 다르면) */
export function hasUnbalancedQuotes(line: string): boolean {
  return (
    count(line, '"') % 2 === 1 ||
    count(line, "'") % 2 === 1 ||
    count(line, "“") !== count(line, "”") ||
    count(line, "‘") !== count(line, "’")
  );
}

/**
 * 수정 초안에서 따옴표 짝이 새로 깨진 줄을 찾는다. 원문에서 이미 짝이 안 맞던 줄과 같은 줄은 빼고,
 * 앞부분(최대 40자)을 돌려준다. 수정안을 되돌리지는 않고 화면에서 확인을 권하는 데만 쓴다.
 */
export function findQuoteIssues(original: string, revised: string): string[] {
  const before = new Set(original.split("\n").filter(hasUnbalancedQuotes).map((l) => l.trim()));
  return revised
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && hasUnbalancedQuotes(l) && !before.has(l))
    .map((l) => (l.length > 40 ? `${l.slice(0, 40)}…` : l));
}
