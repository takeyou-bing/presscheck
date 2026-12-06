import { z } from "zod";

/**
 * 법령·고시 개정 전후 조문 비교와 AI 초안 검증 (scripts/check-laws.ts --ai). 네트워크·파일을 다루지 않는 순수 함수.
 *
 * 본문 조회 (국가법령정보 공동활용 Open API)
 * - 법령 본문: GET https://www.law.go.kr/DRF/lawService.do?OC=&target=law&MST=<법령일련번호>&type=JSON
 *   응답 법령.조문.조문단위[] — 조문번호, 조문가지번호, 조문내용("제3조(영업의 등록)"), 조문여부("조문"/"전문"=장·절 제목),
 *   항(배열 또는 객체: 항내용, 호[]: 호내용, 목[]: 목내용)
 * - 행정규칙 본문: GET https://www.law.go.kr/DRF/lawService.do?OC=&target=admrul&ID=<행정규칙일련번호>&type=JSON
 *   응답 AdmRulService.조문내용(문자열 배열, 한 원소가 한 조문), 별표.별표단위[]: 별표번호, 별표제목, 별표내용(중첩 문자열 배열)
 * 일련번호는 개정될 때마다 바뀌므로, 저장해 둔 이전 일련번호로 개정 전 본문을 받을 수 있다.
 */

export type Article = { key: string; title: string; text: string };

type Json = Record<string, unknown>;
const asArray = <T>(v: T | T[] | undefined | null): T[] => (Array.isArray(v) ? v : v ? [v] : []);
const str = (v: unknown) => (v === undefined || v === null ? "" : String(v));
const clean = (s: string) => s.replace(/[ \t]+/g, " ").trim();

/** 중첩 문자열 배열을 줄 목록으로 */
function flatStrings(v: unknown): string[] {
  if (Array.isArray(v)) return v.flatMap(flatStrings);
  return typeof v === "string" ? [v] : [];
}

/** 법령 본문(lawService target=law) → 조문 목록. 장·절 제목(조문여부 "전문")은 뺀다. */
export function parseLawBody(body: unknown): Article[] {
  const root = (body as Json | null)?.["법령"] as Json | undefined;
  const units = asArray((root?.["조문"] as Json | undefined)?.["조문단위"]) as Json[];
  if (!root || !units.length) throw new Error("법령 본문 형식이 예상과 다릅니다");
  return units
    .filter((u) => str(u["조문여부"]) !== "전문")
    .map((u) => {
      const branch = str(u["조문가지번호"]);
      const key = `제${str(u["조문번호"])}조${branch && branch !== "0" ? `의${branch}` : ""}`;
      const lines = [str(u["조문내용"])];
      for (const h of asArray(u["항"]) as Json[]) {
        if (h["항내용"]) lines.push(str(h["항내용"]));
        for (const ho of asArray(h["호"]) as Json[]) {
          lines.push(str(ho["호내용"]));
          for (const mok of asArray(ho["목"]) as Json[]) lines.push(str(mok["목내용"]));
        }
      }
      return { key, title: clean(str(u["조문내용"])), text: lines.map(clean).filter(Boolean).join("\n") };
    });
}

/** 행정규칙 본문(lawService target=admrul) → 조문 + 별표 목록 */
export function parseAdmrulBody(body: unknown): Article[] {
  const root = (body as Json | null)?.["AdmRulService"] as Json | undefined;
  if (!root) throw new Error("행정규칙 본문 형식이 예상과 다릅니다");
  const articles: Article[] = flatStrings(root["조문내용"]).map((t, i) => {
    const text = clean(t);
    const m = text.match(/^(제\d+조(?:의\d+)?)(\([^)]*\))?/);
    return { key: m ? m[1] : `조문${i + 1}`, title: m ? m[0] : text.slice(0, 30), text };
  });
  const tables = asArray((root["별표"] as Json | undefined)?.["별표단위"]) as Json[];
  for (const t of tables) {
    const no = String(Number(str(t["별표번호"])) || str(t["별표번호"]));
    articles.push({
      key: `별표${no}`,
      title: `[별표 ${no}] ${clean(str(t["별표제목"]))}`,
      text: flatStrings(t["별표내용"]).map(clean).filter(Boolean).join("\n"),
    });
  }
  if (!articles.length) throw new Error("행정규칙 본문에 조문이 없습니다");
  return articles;
}

export type ArticleChange =
  | { kind: "changed"; key: string; title: string; before: string; after: string }
  | { kind: "added"; key: string; title: string; after: string }
  | { kind: "removed"; key: string; title: string; before: string };

/** 비교용: 공백 차이와 개정 이력 꼬리표(<개정 2025.1.31> 등)는 무시한다 */
const comparable = (s: string) => s.replace(/<[^>]*\d{4}\.\s*\d{1,2}\.\s*\d{1,2}[^>]*>/g, "").replace(/\s+/g, "");

/** 조문 키 기준으로 개정 전후를 비교한다 (순서는 개정 후 본문 기준, 삭제된 조문은 끝에) */
export function diffArticles(before: Article[], after: Article[]): ArticleChange[] {
  const old = new Map(before.map((a) => [a.key, a]));
  const seen = new Set<string>();
  const out: ArticleChange[] = [];
  for (const a of after) {
    seen.add(a.key);
    const b = old.get(a.key);
    if (!b) out.push({ kind: "added", key: a.key, title: a.title, after: a.text });
    else if (comparable(b.text) !== comparable(a.text)) out.push({ kind: "changed", key: a.key, title: a.title, before: b.text, after: a.text });
  }
  for (const b of before) if (!seen.has(b.key)) out.push({ kind: "removed", key: b.key, title: b.title, before: b.text });
  return out;
}

/** AI에 보낼 변경 조문 텍스트. 조문 하나와 전체 길이를 제한하고, 잘랐으면 표시한다. */
export function formatChangesForPrompt(changes: ArticleChange[], perArticle = 3000, total = 24000): { text: string; truncated: boolean } {
  const cut = (s: string) => (s.length > perArticle ? `${s.slice(0, perArticle)} …(이하 생략)` : s);
  let truncated = false;
  const parts: string[] = [];
  let used = 0;
  for (const c of changes) {
    const block =
      c.kind === "changed"
        ? `### ${c.title} (개정)\n[개정 전]\n${cut(c.before)}\n[개정 후]\n${cut(c.after)}`
        : c.kind === "added"
          ? `### ${c.title} (신설)\n${cut(c.after)}`
          : `### ${c.title} (삭제)\n${cut(c.before)}`;
    if (used + block.length > total) {
      truncated = true;
      break;
    }
    if (block.includes("…(이하 생략)")) truncated = true;
    parts.push(block);
    used += block.length;
  }
  if (parts.length < changes.length) parts.push(`(변경 조문 ${changes.length - parts.length}건은 길이 제한으로 생략)`);
  return { text: parts.join("\n\n"), truncated };
}

// ---------- AI 출력 스키마 (Structured Outputs) ----------

export const DRAFT_FIELDS = ["rule", "legal_basis"] as const;

export const LawDraftSchema = z.object({
  /** 바뀐 내용 요약 (3~6문장) */
  summary: z.string(),
  /** 영향받는 기준 항목 */
  affected: z.array(z.object({ criterion_id: z.string(), reason: z.string() })),
  /** 기준표 수정 초안: 한 항목의 rule 또는 legal_basis 전체를 새 문장으로 */
  edits: z.array(
    z.object({
      criterion_id: z.string(),
      field: z.enum(DRAFT_FIELDS),
      new_text: z.string(),
      reason: z.string(),
    }),
  ),
  /** 원문을 사람이 직접 확인해야 하는 점 */
  needs_human: z.array(z.string()),
});

export type LawDraft = z.infer<typeof LawDraftSchema>;

export type CriterionRef = { id: string; rule: string; legal_basis: string; file: string };

/**
 * AI 초안을 코드로 검증한다 (CLAUDE.md 규칙 3).
 * - 기준 id는 그 출처를 쓰는 항목(allowed) 중에 있어야 한다
 * - 수정안은 비어 있지 않고 지금 값과 달라야 하며, 같은 항목·필드는 한 번만
 */
export function verifyDraft(draft: LawDraft, allowed: CriterionRef[]): { draft: LawDraft; dropped: string[] } {
  const byId = new Map(allowed.map((c) => [c.id, c]));
  const dropped: string[] = [];
  const affected = draft.affected.filter((a) => {
    if (byId.has(a.criterion_id)) return true;
    dropped.push(`영향 항목 ${a.criterion_id}: 이 출처를 쓰는 기준 항목이 아님`);
    return false;
  });
  const seen = new Set<string>();
  const edits = draft.edits.filter((e) => {
    const c = byId.get(e.criterion_id);
    const tag = `${e.criterion_id}.${e.field}`;
    if (!c) dropped.push(`수정안 ${tag}: 이 출처를 쓰는 기준 항목이 아님`);
    else if (!e.new_text.trim()) dropped.push(`수정안 ${tag}: 빈 문장`);
    else if (e.new_text.trim() === c[e.field].trim()) dropped.push(`수정안 ${tag}: 지금 값과 같음`);
    else if (seen.has(tag)) dropped.push(`수정안 ${tag}: 중복`);
    else {
      seen.add(tag);
      return true;
    }
    return false;
  });
  // 수정안이 있는 항목은 영향 항목에도 넣는다
  for (const e of edits) {
    if (!affected.some((a) => a.criterion_id === e.criterion_id)) affected.push({ criterion_id: e.criterion_id, reason: e.reason });
  }
  return { draft: { ...draft, affected, edits: edits.map((e) => ({ ...e, new_text: e.new_text.trim() })) }, dropped };
}

/**
 * 기준표 파일 텍스트에서 한 항목의 rule/legal_basis 값만 바꾼다. 파일 서식(한 줄 예시 객체 등)을 그대로 두려고
 * JSON을 다시 쓰지 않고 그 항목 범위 안의 문자열만 교체한다. 찾지 못하면 null.
 */
export function replaceCriterionField(fileText: string, id: string, field: (typeof DRAFT_FIELDS)[number], oldValue: string, newValue: string): string | null {
  const idAt = fileText.indexOf(`"id": ${JSON.stringify(id)}`);
  if (idAt < 0) return null;
  const nextId = fileText.indexOf(`"id": "`, idAt + 1);
  const end = nextId < 0 ? fileText.length : nextId;
  const needle = `"${field}": ${JSON.stringify(oldValue)}`;
  const at = fileText.indexOf(needle, idAt);
  if (at < 0 || at > end) return null;
  return fileText.slice(0, at) + `"${field}": ${JSON.stringify(newValue)}` + fileText.slice(at + needle.length);
}

/** 국가법령정보센터 원문 링크 (일련번호 기준: 그 시점의 본문) */
export function lawLink(target: "law" | "admrul", serial: string): string {
  return target === "law"
    ? `https://www.law.go.kr/LSW/lsInfoP.do?lsiSeq=${serial}`
    : `https://www.law.go.kr/LSW/admRulInfoP.do?admRulSeq=${serial}`;
}
