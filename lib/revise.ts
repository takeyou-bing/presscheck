/**
 * 수정본 만들기. 검증된 지적의 원문 위치(start, end)를 뒤에서부터 수정안으로 바꾼다.
 * 뒤에서부터 바꾸므로 앞쪽 위치가 밀리지 않는다. AI를 다시 부르지 않는다.
 */

export type Replacement = { start: number; end: number; suggestion: string };

export type ReviseResult = {
  revised_text: string;
  /** 바꾼 건수 */
  applied: number;
  /** 위치가 잘못됐거나 앞서 바꾼 범위와 겹쳐 건너뛴 건수 */
  skipped: number;
};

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
  return { start: s, end: e };
}

export function reviseText(text: string, replacements: Replacement[]): ReviseResult {
  const sorted = [...replacements].sort((a, b) => b.start - a.start || b.end - a.end);
  let out = text;
  let applied = 0;
  let skipped = 0;
  let limit = text.length; // 이미 바꾼 범위의 시작 위치. 이보다 뒤로 넘어가면 겹침
  for (const r of sorted) {
    const valid =
      Number.isInteger(r.start) && Number.isInteger(r.end) && 0 <= r.start && r.start <= r.end && r.end <= text.length;
    if (!valid || r.end > limit) {
      skipped++;
      continue;
    }
    // 원문 기준으로 넓히되, 이미 바꾼 범위(limit)는 넘지 않는다
    const isDeletion = r.suggestion.trim() === "";
    const span = isDeletion ? widenDeletion(text, r.start, r.end) : r;
    const end = Math.min(span.end, limit);
    out = out.slice(0, span.start) + (isDeletion ? "" : r.suggestion) + out.slice(end);
    limit = span.start;
    applied++;
  }
  return { revised_text: out, applied, skipped };
}
