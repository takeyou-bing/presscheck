/**
 * 법령·고시 개정 확인: npm run check:laws -- [옵션]
 *
 * data/sources.json에서 watch가 "api"인 법령(type law)과 고시(type notice, 행정규칙)를
 * 국가법령정보 공동활용 Open API(인증값 LAW_API_OC)로 조회해, 최신 공포일(발령일)·시행일·일련번호·ID를
 * 저장된 값(api_latest)과 비교하고 바뀐 것을 출력한다. 엔드포인트는 lib/law-check.ts, lib/law-text.ts 주석 참고.
 *
 * 옵션
 *   (없음) / --dry-run   확인 모드(기본). 조회·비교만 하고 파일은 고치지 않는다.
 *   --apply              조회 결과를 data/sources.json에 반영한다 (law_id, api_latest). last_checked는 사람이 원문을
 *                        확인한 날이므로 바꾸지 않는다. --ai와 함께 쓰면 AI 기준표 수정 초안도 data/criteria에 쓴다
 *                        (GitHub Actions가 새 브랜치에 커밋해 PR로 올리고, 사람이 원문과 대조해 확인한 뒤 병합한다).
 *   --init               law_id가 비어 있는 항목을 이름으로 검색해 채운다 (이름이 정확히 같은 현행 법령·고시 1건만).
 *                        --apply 없이 쓰면 채울 값만 보여 준다.
 *   --ai                 개정이 감지되면 개정 전후 본문을 받아 바뀐 조문을 찾고, OPENAI_MODEL_SUMMARY 모델로
 *                        바뀐 내용 요약·영향 기준 id·기준표 수정 초안을 받는다 (Structured Outputs, 기준 id는 코드로 검증).
 *   --report=<파일>      PR 본문용 마크다운 보고서를 쓴다.
 *   --mock               API 대신 가짜 데이터로 흐름만 확인한다 (법령 API 인증값 불필요).
 *                        첫 법령은 개정된 것처럼(가상 조문 포함), 마지막 고시는 검색되지 않는 것처럼 꾸민다.
 *                        파일은 고치지 않는다. 단 GitHub Actions(GITHUB_ACTIONS=true)에서는 --apply를 허용해
 *                        초안 PR(draft) 흐름까지 확인할 수 있다.
 *   --only=<source_id,…> 일부 출처만
 *
 * 인증값(OC)은 출력하지 않는다. GITHUB_OUTPUT이 있으면 changed, signature, title을 써서 워크플로가 PR을 만들게 한다.
 */
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { CriteriaFileSchema, SourcesFileSchema, type Source } from "../lib/criteria";
import {
  diffLatest,
  isRevised,
  parseSearchResponse,
  pickRecord,
  queryName,
  targetFor,
  toApiLatest,
  type FieldChange,
  type LawRecord,
  type LawTarget,
} from "../lib/law-check";
import {
  diffArticles,
  formatChangesForPrompt,
  lawLink,
  parseAdmrulBody,
  parseLawBody,
  replaceCriterionField,
  type Article,
  type ArticleChange,
  type CriterionRef,
  type LawDraft,
} from "../lib/law-text";

const ROOT = path.resolve(__dirname, "..");
const SOURCES_PATH = path.join(ROOT, "data", "sources.json");
const CRITERIA_DIR = path.join(ROOT, "data", "criteria");
const SEARCH_URL = "https://www.law.go.kr/DRF/lawSearch.do";
const BODY_URL = "https://www.law.go.kr/DRF/lawService.do";

// ---------- 옵션 ----------
const argv = process.argv.slice(2);
const has = (flag: string) => argv.includes(flag);
const valueOf = (name: string) => argv.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1);
const known = ["--dry-run", "--apply", "--init", "--mock", "--ai"];
const unknown = argv.filter((a) => !known.includes(a) && !a.startsWith("--only=") && !a.startsWith("--report="));
if (unknown.length) {
  console.error(
    `알 수 없는 옵션: ${unknown.join(" ")}\n사용법: npm run check:laws -- [--init] [--apply] [--ai] [--report=파일] [--mock] [--only=id,…]`,
  );
  process.exit(1);
}
const MOCK = has("--mock");
const INIT = has("--init");
const AI = has("--ai");
const REPORT = valueOf("--report");
const IN_ACTIONS = process.env.GITHUB_ACTIONS === "true";
const APPLY_FLAG = has("--apply") && !has("--dry-run");
/** --mock은 GitHub Actions에서만 파일을 고친다 (draft PR로 흐름 확인용) */
const APPLY = APPLY_FLAG && (!MOCK || IN_ACTIONS);
if (has("--apply") && has("--dry-run")) console.log("--dry-run과 --apply를 함께 주어 확인 모드로 실행합니다.");
if (MOCK && APPLY_FLAG && !IN_ACTIONS) console.log("--mock은 로컬에서 파일을 고치지 않습니다. --apply는 무시합니다.");
const ONLY = new Set(
  (valueOf("--only") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
);

const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });

// .env.local이 있으면 읽는다 (이미 있는 환경 변수가 우선). GitHub Actions에서는 Secrets로 들어온다.
try {
  process.loadEnvFile(path.join(ROOT, ".env.local"));
} catch {
  /* 없으면 환경 변수만 본다 */
}

// ---------- 데이터 ----------
const sources: Source[] = SourcesFileSchema.parse(JSON.parse(readFileSync(SOURCES_PATH, "utf8")));
const selected = sources.filter((s) => s.watch === "api" && (ONLY.size === 0 || ONLY.has(s.source_id)));
/**
 * --mock이고 --init이 아니면 "이미 초기화해 값을 저장해 둔 상태"를 흉내 낸다 (가상 law_id·api_latest).
 * 그래야 개정 감지·변경 없음·확인 실패 흐름을 실제 파일과 상관없이 볼 수 있다.
 */
const targets: Source[] =
  MOCK && !INIT
    ? selected.map((s, i) => ({
        ...s,
        law_id: s.law_id || mockId(i + 1),
        api_latest: s.api_latest ?? {
          serial: String(100000 + i + 1),
          announced_on: "2025-01-01",
          number: String(i + 1),
          effective_on: "2025-07-01",
          revision: "일부개정",
          checked_on: "2026-12-01",
        },
      }))
    : selected;

function mockId(n: number) {
  return `MOCK${String(n).padStart(4, "0")}`;
}
if (ONLY.size) {
  const missing = [...ONLY].filter((id) => !sources.some((s) => s.source_id === id));
  if (missing.length) console.log(`sources.json에 없는 source_id: ${missing.join(", ")}`);
}

/** 출처 id → 그 출처를 쓰는 기준 항목 (항목 근거·예시·예외 포함) */
function criteriaUsing(): Map<string, CriterionRef[]> {
  const map = new Map<string, Map<string, CriterionRef>>();
  for (const f of readdirSync(CRITERIA_DIR).filter((x) => x.endsWith(".json"))) {
    const file = CriteriaFileSchema.parse(JSON.parse(readFileSync(path.join(CRITERIA_DIR, f), "utf8")));
    for (const item of file.items) {
      const ref: CriterionRef = { id: item.id, rule: item.rule, legal_basis: item.legal_basis, file: f };
      const sids = [item.source_id, ...[...item.bad_examples, ...item.good_examples, ...item.exceptions].map((e) => e.source_id)];
      for (const sid of sids) {
        if (!sid) continue;
        if (!map.has(sid)) map.set(sid, new Map());
        map.get(sid)!.set(item.id, ref);
      }
    }
  }
  return new Map([...map].map(([k, v]) => [k, [...v.values()].sort((a, b) => a.id.localeCompare(b.id))]));
}
const usedBy = criteriaUsing();

// ---------- 조회 (실제 API / 가짜) ----------
type Search = (target: LawTarget, query: string, source: Source) => Promise<LawRecord[]>;
type Body = (target: LawTarget, serial: string, source: Source) => Promise<Article[]>;

/** 재시도 간격(ms). 해외(GitHub 러너)에서 첫 연결이 끊기는 일이 있어 연결 실패·5xx만 다시 시도한다. */
const RETRY_DELAYS = [3_000, 8_000];

/** fetch 오류의 실제 원인 (Node는 "fetch failed" 뒤 cause에 코드·메시지를 둔다). 인증값은 지운다. */
function describeFetchError(e: unknown, oc: string): string {
  const err = e as Error & { cause?: { code?: string; message?: string } };
  if (err.name === "TimeoutError") return "20초 안에 응답 없음";
  const cause = err.cause ? [err.cause.code, err.cause.message].filter(Boolean).join(" ") : "";
  const msg = cause ? `${err.message} (${cause})` : err.message;
  return oc ? msg.replaceAll(oc, "***") : msg;
}

async function fetchWithRetry(url: URL, oc: string): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    let problem: string;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
      if (res.status < 500) return res;
      problem = `HTTP ${res.status}`;
      if (attempt >= RETRY_DELAYS.length) return res;
    } catch (e) {
      problem = `연결 실패: ${describeFetchError(e, oc)}`;
      if (attempt >= RETRY_DELAYS.length) throw new Error(`${problem} (${attempt + 1}회 시도)`);
    }
    console.log(`  … ${problem} — ${RETRY_DELAYS[attempt] / 1000}초 뒤 다시 시도`);
    await new Promise((r) => setTimeout(r, RETRY_DELAYS[attempt]));
  }
}

async function getJson(url: URL, oc: string): Promise<unknown> {
  const res = await fetchWithRetry(url, oc);
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  try {
    return JSON.parse(text);
  } catch {
    // 인증 실패 등은 JSON이 아닌 안내 문구로 온다. 인증값이 섞여 있을 수 있어 지운다.
    throw new Error(`JSON이 아닌 응답: ${(oc ? text.replaceAll(oc, "***") : text).replace(/\s+/g, " ").slice(0, 120)}`);
  }
}

function realSearch(oc: string): Search {
  return async (target, query) => {
    const url = new URL(SEARCH_URL);
    for (const [k, v] of Object.entries({ OC: oc, target, type: "JSON", query, display: "100" })) url.searchParams.set(k, v);
    return parseSearchResponse(target, await getJson(url, oc));
  };
}

function realBody(oc: string): Body {
  return async (target, serial) => {
    const url = new URL(BODY_URL);
    const params = { OC: oc, target, type: "JSON", ...(target === "law" ? { MST: serial } : { ID: serial }) };
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const body = await getJson(url, oc);
    return target === "law" ? parseLawBody(body) : parseAdmrulBody(body);
  };
}

/** 가짜 API: 저장된 값(없으면 가상 값)을 돌려주되, 첫 법령은 개정, 마지막 고시는 검색 실패로 꾸민다 */
function mockSearch(list: Source[]): Search {
  const firstLaw = list.find((s) => s.type === "law")?.source_id;
  const lastNotice = [...list].reverse().find((s) => s.type === "notice")?.source_id;
  return async (target, _query, source) => {
    if (source.source_id === lastNotice) return [];
    const i = list.indexOf(source) + 1;
    const base: LawRecord = {
      id: source.law_id || mockId(i),
      name: queryName(source.name),
      serial: source.api_latest?.serial ?? String(100000 + i),
      announced_on: source.api_latest?.announced_on ?? "2025-01-01",
      number: source.api_latest?.number ?? `${i}`,
      effective_on: source.api_latest?.effective_on ?? "2025-07-01",
      revision: source.api_latest?.revision ?? "일부개정",
      status: "현행",
    };
    if (source.source_id !== firstLaw) return [base];
    const revised: LawRecord = {
      ...base,
      serial: String(Number(base.serial) + 1 || 999999),
      announced_on: "2026-12-01",
      number: `${Number(base.number) + 1 || 1}`,
      effective_on: "2027-06-02",
      revision: "일부개정",
    };
    // 개정 전 레코드는 연혁으로 함께 온다
    return [revised, { ...base, status: "연혁" }];
  };
}

/** 가짜 본문: 개정 전후로 한 조문이 바뀌고 한 조문이 신설된 것처럼 꾸민다 (내용은 흐름 확인용 가상 문장) */
function mockBody(list: Source[]): Body {
  return async (_target, serial, source) => {
    const revisedSerial = String(Number(source.api_latest?.serial ?? 0) + 1);
    const isNew = serial === revisedSerial;
    const name = queryName(source.name);
    const common: Article[] = [{ key: "제1조", title: "제1조(목적)", text: `제1조(목적) 이 법은 ${name}의 목적을 정한다. [가상 조문]` }];
    const before: Article = {
      key: "제3조",
      title: "제3조(부당한 표시·광고 행위의 금지)",
      text: "제3조(부당한 표시·광고 행위의 금지) ① 사업자등은 소비자를 속이거나 소비자로 하여금 잘못 알게 할 우려가 있는 표시·광고를 하여서는 아니 된다.\n1. 거짓·과장의 표시·광고\n2. 기만적인 표시·광고 [가상 조문]",
    };
    if (!isNew || !list.includes(source)) return [...common, before];
    return [
      ...common,
      { ...before, text: before.text.replace(" [가상 조문]", "\n3. 인공지능으로 만든 가상 인물을 실제 소비자나 전문가인 것처럼 보이게 하는 표시·광고 [가상 개정]") },
      {
        key: "제3조의2",
        title: "제3조의2(가상 인물 표시)",
        text: "제3조의2(가상 인물 표시) 사업자등은 표시·광고에 인공지능으로 만든 가상 인물을 등장시키는 경우 그 사실을 함께 표시하여야 한다. [가상 신설]",
      },
    ];
  };
}

// ---------- 실행 ----------
type Outcome =
  | { kind: "init"; source: Source; record: LawRecord; changes: FieldChange[] }
  | { kind: "revised" | "first" | "changed"; source: Source; record: LawRecord; changes: FieldChange[] }
  | { kind: "same"; source: Source; record: LawRecord }
  | { kind: "no_id"; source: Source }
  | { kind: "skip"; source: Source; reason: string }
  | { kind: "fail"; source: Source; reason: string; candidates: string[] };

type WithChanges = Extract<Outcome, { changes: FieldChange[] }>;

/** 개정 1건에 대한 조문 비교·AI 초안 결과 */
type Analysis = {
  source: Source;
  record: LawRecord;
  target: LawTarget;
  criteria: CriterionRef[];
  articleChanges: ArticleChange[] | null;
  bodyError?: string;
  draft?: LawDraft;
  dropped?: string[];
  aiError?: string;
  model?: string;
  applied: { id: string; field: string; before: string; after: string; reason: string }[];
  notApplied: string[];
};

async function main() {
  const oc = MOCK ? "" : (process.env.LAW_API_OC ?? "");
  if (!MOCK && !oc) {
    console.error("LAW_API_OC가 없습니다. .env.local에 국가법령정보 공동활용 인증값을 넣어 주세요 (--mock은 인증값 없이 동작).");
    process.exit(1);
  }
  const search = MOCK ? mockSearch(targets) : realSearch(oc);
  const body = MOCK ? mockBody(targets) : realBody(oc);

  console.log(
    `\n[법령·고시 개정 확인] ${MOCK ? "가짜 데이터(--mock)" : "국가법령정보 Open API"} · ${APPLY ? "반영 모드(--apply)" : "확인 모드"}${INIT ? " · 초기화(--init)" : ""}${AI ? " · AI 초안(--ai)" : ""} · 대상 ${targets.length}건 · ${today}`,
  );

  const outcomes: Outcome[] = [];
  for (const source of targets) {
    const target = targetFor(source.type);
    if (!target) {
      outcomes.push({ kind: "skip", source, reason: `type ${source.type}는 API 조회 대상이 아님 (watch를 manual로)` });
      continue;
    }
    if (!source.law_id && !INIT) {
      outcomes.push({ kind: "no_id", source });
      continue;
    }
    let records: LawRecord[];
    try {
      records = await search(target, queryName(source.name), source);
    } catch (e) {
      outcomes.push({ kind: "fail", source, reason: (e as Error).message, candidates: [] });
      continue;
    }
    const m = pickRecord(source, records);
    if (!m.ok) {
      const reason =
        m.reason === "ambiguous"
          ? "이름이 같은 현행 항목이 여러 건이라 고르지 않음"
          : source.law_id
            ? `law_id ${source.law_id}에 해당하는 항목을 이름 검색 결과에서 찾지 못함 (이름이 바뀌었을 수 있음)`
            : "이름이 정확히 같은 현행 항목을 찾지 못함";
      outcomes.push({ kind: "fail", source, reason, candidates: m.candidates.map((c) => `${c.name} [${c.id}]`) });
      continue;
    }
    const changes = diffLatest(target, source.api_latest, m.record);
    if (!source.law_id) outcomes.push({ kind: "init", source, record: m.record, changes });
    else if (!changes.length) outcomes.push({ kind: "same", source, record: m.record });
    else if (!source.api_latest) outcomes.push({ kind: "first", source, record: m.record, changes });
    else outcomes.push({ kind: isRevised(source.api_latest, m.record) ? "revised" : "changed", source, record: m.record, changes });
  }

  report(outcomes);

  // ---------- 개정 전후 조문 비교 + AI 초안 ----------
  const analyses: Analysis[] = [];
  if (AI) {
    const { draftLawUpdate } = await import("../lib/law-ai");
    for (const o of outcomes.filter((x): x is WithChanges => x.kind === "revised")) {
      const target = targetFor(o.source.type)!;
      const a: Analysis = {
        source: o.source,
        record: o.record,
        target,
        criteria: usedBy.get(o.source.source_id) ?? [],
        articleChanges: null,
        applied: [],
        notApplied: [],
      };
      analyses.push(a);
      console.log(`\n[AI 초안] ${label(o.source)}`);
      try {
        const [oldArticles, newArticles] = await Promise.all([
          body(target, o.source.api_latest!.serial, o.source),
          body(target, o.record.serial, o.source),
        ]);
        a.articleChanges = diffArticles(oldArticles, newArticles);
        console.log(`  개정 전 ${oldArticles.length}개 · 개정 후 ${newArticles.length}개 조문(별표 포함) · 바뀐 조문 ${a.articleChanges.length}개`);
      } catch (e) {
        a.bodyError = (e as Error).message;
        console.log(`  본문 조회 실패: ${a.bodyError} — AI 초안을 만들지 않습니다`);
        continue;
      }
      const { text, truncated } = formatChangesForPrompt(a.articleChanges);
      const res = await draftLawUpdate({
        sourceName: queryName(o.source.name),
        revision: o.record.revision,
        announcedOn: o.record.announced_on,
        effectiveOn: o.record.effective_on,
        changesText: text,
        truncated,
        criteria: a.criteria,
      });
      a.model = res.model;
      if (!res.ok) {
        a.aiError = res.message;
        console.log(`  AI 초안 실패 (${res.model || "모델 미설정"}): ${res.message}`);
        continue;
      }
      a.draft = res.draft;
      a.dropped = res.dropped;
      const u = res.usage;
      console.log(`  모델 ${res.model} · 입력 ${u?.input_tokens ?? "?"} / 출력 ${u?.output_tokens ?? "?"} 토큰`);
      console.log(`  요약: ${res.draft.summary}`);
      console.log(`  영향 기준: ${res.draft.affected.map((x) => x.criterion_id).join(", ") || "(없음)"}`);
      for (const e of res.draft.edits) console.log(`  수정 초안 ${e.criterion_id}.${e.field}: ${e.new_text}`);
      for (const d of res.dropped) console.log(`  (코드 검증에서 뺌) ${d}`);
    }
  }

  // ---------- 반영 ----------
  const updates = outcomes.filter((o): o is WithChanges => "changes" in o);
  let wroteSources = false;
  let wroteCriteria = 0;
  if (!updates.length) {
    console.log("\n반영할 변경이 없습니다.\n");
  } else if (!APPLY) {
    console.log(`\n확인 모드라 파일을 고치지 않았습니다. 반영하려면 --apply를 붙여 다시 실행하세요 (${updates.length}건).\n`);
  } else {
    const byId = new Map(updates.map((o) => [o.source.source_id, o.record]));
    const next = sources.map((s) => {
      const r = byId.get(s.source_id);
      return r ? { ...s, law_id: s.law_id || r.id, api_latest: toApiLatest(r, today) } : s;
    });
    SourcesFileSchema.parse(next);
    writeFileSync(SOURCES_PATH, JSON.stringify(next, null, 2) + "\n", "utf8");
    wroteSources = true;
    console.log(`\ndata/sources.json에 ${updates.length}건을 반영했습니다.`);
    wroteCriteria = applyCriteriaDrafts(analyses);
    if (wroteCriteria) console.log(`기준표 수정 초안 ${wroteCriteria}건을 data/criteria에 썼습니다 (checked_at은 그대로, PR에서 사람이 확인).`);
    console.log("npm run validate로 확인하세요.\n");
  }

  const fails = outcomes.filter((o) => o.kind === "fail");
  if (REPORT) {
    writeFileSync(path.resolve(REPORT), buildReport(outcomes, analyses, fails), "utf8");
    console.log(`보고서: ${REPORT}`);
  }
  writeGithubOutput(updates, analyses, wroteSources || wroteCriteria > 0);

  if (fails.length) process.exitCode = 1;
}

/** AI 수정 초안을 기준표 파일에 쓴다. 파일 서식을 지키려고 그 항목의 문자열만 바꾼다. */
function applyCriteriaDrafts(analyses: Analysis[]): number {
  let count = 0;
  const texts = new Map<string, string>();
  for (const a of analyses) {
    for (const e of a.draft?.edits ?? []) {
      const ref = a.criteria.find((c) => c.id === e.criterion_id)!;
      const file = path.join(CRITERIA_DIR, ref.file);
      const current = texts.get(file) ?? readFileSync(file, "utf8");
      const before = ref[e.field];
      const next = replaceCriterionField(current, e.criterion_id, e.field, before, e.new_text);
      if (!next) {
        a.notApplied.push(`${e.criterion_id}.${e.field}: 파일에서 지금 값을 찾지 못함`);
        continue;
      }
      try {
        CriteriaFileSchema.parse(JSON.parse(next));
      } catch (err) {
        a.notApplied.push(`${e.criterion_id}.${e.field}: 스키마 검사 실패 (${(err as Error).message.slice(0, 80)})`);
        continue;
      }
      texts.set(file, next);
      ref[e.field] = e.new_text; // 같은 항목의 다른 수정이 이어서 맞도록
      a.applied.push({ id: e.criterion_id, field: e.field, before, after: e.new_text, reason: e.reason });
      count++;
    }
  }
  for (const [file, text] of texts) writeFileSync(file, text, "utf8");
  return count;
}

function writeGithubOutput(updates: WithChanges[], analyses: Analysis[], changed: boolean) {
  const out = process.env.GITHUB_OUTPUT;
  if (!out) return;
  const revised = updates.filter((o) => o.kind === "revised");
  const key = updates.map((o) => `${o.source.source_id}:${o.record.serial}:${o.record.announced_on}`).sort().join("|");
  const signature = createHash("sha256").update(`${MOCK ? "mock|" : ""}${key}`).digest("hex").slice(0, 10);
  const names = (revised.length ? revised : updates).map((o) => queryName(o.source.name));
  const head = revised.length ? "법령·고시 개정 감지" : "법령·고시 조회 정보 갱신";
  const title = `${MOCK ? "[MOCK] " : ""}${head}: ${names.slice(0, 2).join(", ")}${names.length > 2 ? ` 외 ${names.length - 2}건` : ""}`;
  const drafts = analyses.reduce((n, a) => n + a.applied.length, 0);
  appendFileSync(
    out,
    [`changed=${changed}`, `revised=${revised.length > 0}`, `drafts=${drafts}`, `signature=${signature}`, `title=${title.replace(/\n/g, " ")}`].join("\n") + "\n",
  );
}

function label(s: Source) {
  return `${s.source_id} — ${queryName(s.name)}`;
}

function upcomingSourceIds(): Set<string> {
  try {
    const items = JSON.parse(readFileSync(path.join(ROOT, "data", "upcoming.json"), "utf8")) as { source_id: string }[];
    return new Set(items.map((x) => x.source_id));
  } catch {
    return new Set();
  }
}

function upcomingNote(r: LawRecord, s: Source): string | null {
  if (r.effective_on <= today) return null;
  return upcomingSourceIds().has(s.source_id)
    ? `시행 예정(${r.effective_on}) — data/upcoming.json에 이미 있음, 내용이 맞는지 확인`
    : `시행 예정(${r.effective_on}) — data/upcoming.json에 추가할지 검토`;
}

function report(outcomes: Outcome[]) {
  const section = (title: string, xs: Outcome[], line: (o: Outcome) => string[]) => {
    if (!xs.length) return;
    console.log(`\n[${title}] ${xs.length}건`);
    for (const o of xs) for (const l of line(o)) console.log(l);
  };
  const changeLines = (changes: FieldChange[]) => changes.map((c) => `    ${c.field}: ${c.before} → ${c.after}`);
  const up = (r: LawRecord, s: Source) => [upcomingNote(r, s)].filter((x): x is string => !!x).map((x) => `    ※ ${x}`);
  const of = (kind: Outcome["kind"]) => outcomes.filter((o) => o.kind === kind);

  section("개정 감지", of("revised"), (o) => {
    const r = (o as WithChanges).record;
    const ids = (usedBy.get(o.source.source_id) ?? []).map((c) => c.id);
    return [
      `  ● ${label(o.source)} (${r.revision})`,
      ...changeLines((o as WithChanges).changes),
      `    영향 기준 항목: ${ids.length ? ids.join(", ") : "(없음)"} — 원문을 확인한 뒤 사람이 기준표를 고치세요`,
      ...up(r, o.source),
    ];
  });
  section("값 변경 (개정 아님)", of("changed"), (o) => [`  ● ${label(o.source)}`, ...changeLines((o as WithChanges).changes)]);
  section("law_id 초기화 (--init)", of("init"), (o) => {
    const r = (o as WithChanges).record;
    return [
      `  ● ${label(o.source)} → law_id ${r.id} (${r.name})`,
      `    공포·발령 ${r.announced_on} 제${r.number}호 · 시행 ${r.effective_on} · ${r.revision}`,
      ...up(r, o.source),
    ];
  });
  section("처음 기록 (저장된 api_latest 없음)", of("first"), (o) => {
    const r = (o as WithChanges).record;
    return [`  ● ${label(o.source)}: 공포·발령 ${r.announced_on} · 시행 ${r.effective_on} · ${r.revision}`, ...up(r, o.source)];
  });
  section("변경 없음", of("same"), (o) => [`  · ${label(o.source)}`]);
  section("law_id 없음", of("no_id"), (o) => [`  · ${label(o.source)} — --init으로 채우세요`]);
  section("건너뜀", of("skip"), (o) => [`  · ${label(o.source)}: ${(o as Extract<Outcome, { kind: "skip" }>).reason}`]);
  section("확인 실패", of("fail"), (o) => failLines(o as Extract<Outcome, { kind: "fail" }>).map((l, i) => (i ? `    ${l}` : `  ✕ ${l}`)));
}

function failLines(f: Extract<Outcome, { kind: "fail" }>): string[] {
  const lines = [`${label(f.source)}: ${f.reason}`];
  const networkError = /^(연결 실패|HTTP|JSON이 아닌)/.test(f.reason);
  if (f.candidates.length) {
    lines.push(`검색 결과: ${f.candidates.join(" / ")}`);
    lines.push(`→ 이름이 조금 다른 항목이 검색됩니다. 공식 명칭이 맞는지 확인하고 sources.json의 name을 고친 뒤 다시 실행하세요.`);
  } else if (f.source.type === "notice" && !networkError) {
    lines.push(`→ 이 고시는 API 검색으로 확인되지 않습니다. sources.json에서 watch를 "manual"로 바꾸는 것을 검토하세요.`);
  }
  return lines;
}

// ---------- PR 본문 (마크다운) ----------
function buildReport(outcomes: Outcome[], analyses: Analysis[], fails: Outcome[]): string {
  const md: string[] = [];
  const esc = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
  const quote = (s: string) => s.split("\n").map((l) => `> ${l}`).join("\n");
  md.push(`## 법령·고시 개정 확인 결과 (${today})`, "");
  if (MOCK) {
    md.push("> [!WARNING]", "> **가짜 데이터(--mock)로 만든 PR입니다.** 일련번호·조문은 흐름 확인용 가상 값이니 병합하지 말고 닫아 주세요.", "");
  }
  const byKind = (k: Outcome["kind"]) => outcomes.filter((o) => o.kind === k) as WithChanges[];
  const hasUpdates = outcomes.some((o) => "changes" in o);
  md.push(
    hasUpdates
      ? "`scripts/check-laws.ts`가 국가법령정보 공동활용 Open API로 `data/sources.json`의 법령·고시를 조회해 만든 PR입니다. " +
          "기준표 수정은 AI 초안이므로 **원문과 대조해 확인한 뒤** 병합하세요 (CLAUDE.md 규칙 5)."
      : "`scripts/check-laws.ts`가 국가법령정보 공동활용 Open API로 `data/sources.json`의 법령·고시를 조회한 결과입니다. 바뀐 것이 없어 PR은 만들지 않았습니다.",
    "",
  );
  const same = outcomes.filter((o) => o.kind === "same").length;
  md.push(`조회 대상 ${outcomes.length}건 · 변경 없음 ${same}건 · 확인 실패 ${fails.length}건`, "");
  const revised = byKind("revised");
  if (revised.length) {
    md.push(`### 개정 감지 ${revised.length}건`, "");
    for (const o of revised) {
      const target = targetFor(o.source.type)!;
      const a = analyses.find((x) => x.source.source_id === o.source.source_id);
      md.push(`#### ${queryName(o.source.name)} (\`${o.source.source_id}\`)`, "");
      md.push("| 항목 | 이전 | 최신 |", "|---|---|---|", ...o.changes.map((c) => `| ${c.field} | ${esc(c.before)} | ${esc(c.after)} |`), "");
      md.push(
        "원문 링크",
        `- 개정 후: ${lawLink(target, o.record.serial)}`,
        `- 개정 전: ${lawLink(target, o.source.api_latest!.serial)}`,
        ...(o.source.url ? [`- sources.json에 등록된 주소: ${o.source.url}`] : []),
        "",
      );
      const note = upcomingNote(o.record, o.source);
      if (note) md.push(`※ ${note}`, "");
      const ids = (usedBy.get(o.source.source_id) ?? []).map((c) => `\`${c.id}\``);
      md.push(`이 출처를 쓰는 기준 항목: ${ids.length ? ids.join(", ") : "(없음)"}`, "");

      if (!AI || !a) {
        md.push("_AI 요약을 실행하지 않았습니다 (--ai 없음)._", "");
        continue;
      }
      if (a.bodyError) {
        md.push(`_본문 조회 실패: ${a.bodyError} — 원문을 직접 비교해 주세요._`, "");
        continue;
      }
      const changes = a.articleChanges ?? [];
      md.push(`**바뀐 조문 ${changes.length}개**: ${changes.map((c) => `${c.title}(${c.kind === "changed" ? "개정" : c.kind === "added" ? "신설" : "삭제"})`).join(", ") || "본문 조문 차이 없음 (부칙·서식만 바뀌었을 수 있음)"}`, "");
      if (changes.length) {
        md.push("<details><summary>개정 전후 조문 보기</summary>", "");
        for (const c of changes.slice(0, 15)) {
          md.push(`**${c.title}**`, "");
          if (c.kind !== "added") md.push("개정 전", "", quote(c.before.slice(0, 1500)), "");
          if (c.kind !== "removed") md.push("개정 후", "", quote(c.after.slice(0, 1500)), "");
        }
        if (changes.length > 15) md.push(`(나머지 ${changes.length - 15}개는 원문 링크에서 확인)`, "");
        md.push("</details>", "");
      }
      if (a.aiError) {
        md.push(`_AI 초안 실패: ${a.aiError}_`, "");
        continue;
      }
      const d = a.draft!;
      md.push(`**AI 요약** (${a.model})`, "", d.summary, "");
      md.push("**영향받는 기준**", "", ...(d.affected.length ? d.affected.map((x) => `- \`${x.criterion_id}\`: ${x.reason}`) : ["- (없음)"]), "");
      if (a.applied.length) {
        md.push("**기준표 수정 초안 (이 PR에 포함)**", "");
        for (const e of a.applied) {
          md.push(`- \`${e.id}\` \`${e.field}\` — ${e.reason}`, `  - 이전: ${e.before}`, `  - 초안: ${e.after}`);
        }
        md.push("");
      } else if (d.edits.length) {
        md.push("**기준표 수정 초안 (파일에는 쓰지 않음)**", "", ...d.edits.map((e) => `- \`${e.criterion_id}\` \`${e.field}\`: ${e.new_text} — ${e.reason}`), "");
      } else {
        md.push("기준표 수정 초안: 없음", "");
      }
      if (a.notApplied.length) md.push("반영하지 못한 초안", "", ...a.notApplied.map((x) => `- ${x}`), "");
      if (d.needs_human.length) md.push("**사람이 확인할 점**", "", ...d.needs_human.map((x) => `- ${x}`), "");
      if (a.dropped?.length) md.push("코드 검증에서 뺀 AI 출력", "", ...a.dropped.map((x) => `- ${x}`), "");
    }
  }

  const others = [...byKind("changed"), ...byKind("first"), ...byKind("init")];
  if (others.length) {
    md.push(`### 조회 정보 갱신 ${others.length}건 (개정 아님)`, "");
    for (const o of others) {
      md.push(`- ${queryName(o.source.name)} (\`${o.source.source_id}\`): ${o.changes.map((c) => `${c.field} ${c.before} → ${c.after}`).join(", ")} — ${lawLink(targetFor(o.source.type)!, o.record.serial)}`);
    }
    md.push("");
  }
  if (fails.length) {
    md.push(`### 확인 실패 ${fails.length}건`, "", ...fails.flatMap((f) => failLines(f as Extract<Outcome, { kind: "fail" }>).map((l, i) => (i ? `  - ${l}` : `- ${l}`))), "");
  }

  if (!hasUpdates) return md.join("\n");
  md.push(
    "### 검토 체크리스트",
    "",
    "- [ ] 원문 링크에서 개정 전후 조문과 부칙(시행일)을 확인했다",
    "- [ ] 기준표 수정 초안이 원문과 맞는지 확인하고, 필요하면 이 브랜치에서 고쳤다",
    "- [ ] 확인한 기준 항목의 `checked_at`과 해당 출처의 `last_checked`를 확인한 날짜로 고쳤다",
    "- [ ] 시행일이 미래면 `data/upcoming.json`을 검토했다",
    "- [ ] `npm run validate`와 `npm test`가 통과한다",
    "",
  );
  return md.join("\n");
}

main().catch((e) => {
  console.error(`오류: ${(e as Error).message}`);
  process.exit(1);
});
