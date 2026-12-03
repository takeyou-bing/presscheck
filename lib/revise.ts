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

export function reviseText(text: string, replacements: Replacement[]): ReviseResult {
  const sorted = [...replacements].sort((a, b) => b.start - a.start || b.end - a.end);
  let out = text;
  let applied = 0;
  let skipped = 0;
  let limit = text.length; // 이미 바꾼 범위의 시작 위치. 이보다 뒤로 넘어가면 겹침
  for (const r of sorted) {
    const valid = Number.isInteger(r.start) && Number.isInteger(r.end) && 0 <= r.start && r.start <= r.end;
    if (!valid || r.end > limit) {
      skipped++;
      continue;
    }
    out = out.slice(0, r.start) + r.suggestion + out.slice(r.end);
    limit = r.start;
    applied++;
  }
  return { revised_text: out, applied, skipped };
}
