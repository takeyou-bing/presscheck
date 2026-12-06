/**
 * 법령·고시 개정 확인: npm run check:laws -- [옵션]
 *
 * data/sources.json에서 watch가 "api"인 법령(type law)과 고시(type notice, 행정규칙)를
 * 국가법령정보 공동활용 Open API(인증값 LAW_API_OC)로 조회해, 최신 공포일(발령일)·시행일·일련번호·ID를
 * 저장된 값(api_latest)과 비교하고 바뀐 것을 출력한다. 엔드포인트는 lib/law-check.ts 주석 참고.
 *
 * 옵션
 *   (없음) / --dry-run   확인 모드(기본). 조회·비교만 하고 파일은 고치지 않는다.
 *   --apply              조회 결과를 data/sources.json에 반영한다 (law_id, api_latest). last_checked는 사람이 원문을
 *                        확인한 날이므로 바꾸지 않는다.
 *   --init               law_id가 비어 있는 항목을 이름으로 검색해 채운다 (이름이 정확히 같은 현행 법령·고시 1건만).
 *                        --apply 없이 쓰면 채울 값만 보여 준다.
 *   --mock               API 대신 가짜 데이터로 흐름만 확인한다 (네트워크·인증값 불필요, 파일은 절대 고치지 않음).
 *                        첫 법령은 개정된 것처럼, 마지막 고시는 검색되지 않는 것처럼 꾸민다.
 *   --only=<source_id,…> 일부 출처만
 *
 * 인증값(OC)은 출력하지 않는다. 개정이 감지되면 그 출처를 쓰는 기준 항목을 알려 주며, 기준표 수정은 사람이 원문을
 * 확인한 뒤 한다 (CLAUDE.md 규칙 5).
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { SourcesFileSchema, type Source } from "../lib/criteria";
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

const ROOT = path.resolve(__dirname, "..");
const SOURCES_PATH = path.join(ROOT, "data", "sources.json");
const CRITERIA_DIR = path.join(ROOT, "data", "criteria");
const API_URL = "https://www.law.go.kr/DRF/lawSearch.do";

// ---------- 옵션 ----------
const argv = process.argv.slice(2);
const has = (flag: string) => argv.includes(flag);
const known = ["--dry-run", "--apply", "--init", "--mock"];
const unknown = argv.filter((a) => !known.includes(a) && !a.startsWith("--only="));
if (unknown.length) {
  console.error(`알 수 없는 옵션: ${unknown.join(" ")}\n사용법: npm run check:laws -- [--init] [--apply] [--mock] [--only=id,…]`);
  process.exit(1);
}
const MOCK = has("--mock");
const INIT = has("--init");
const APPLY = has("--apply") && !has("--dry-run");
if (has("--apply") && has("--dry-run")) console.log("--dry-run과 --apply를 함께 주어 확인 모드로 실행합니다.");
if (MOCK && APPLY) console.log("--mock에서는 파일을 고치지 않습니다. --apply는 무시합니다.");
const ONLY = new Set(
  (argv.find((a) => a.startsWith("--only="))?.slice("--only=".length) ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
);

const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });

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

/** 출처 id → 그 출처를 쓰는 기준 항목 id (항목 근거·예시·예외 포함) */
function criteriaUsing(): Map<string, string[]> {
  const map = new Map<string, Set<string>>();
  const add = (sid: string | null | undefined, id: string) => {
    if (!sid) return;
    if (!map.has(sid)) map.set(sid, new Set());
    map.get(sid)!.add(id);
  };
  for (const f of readdirSync(CRITERIA_DIR).filter((x) => x.endsWith(".json"))) {
    const file = JSON.parse(readFileSync(path.join(CRITERIA_DIR, f), "utf8")) as {
      items: { id: string; source_id: string; [k: string]: unknown }[];
    };
    for (const item of file.items) {
      add(item.source_id, item.id);
      for (const k of ["bad_examples", "good_examples", "exceptions"]) {
        for (const ex of (item[k] as { source_id: string | null }[] | undefined) ?? []) add(ex.source_id, item.id);
      }
    }
  }
  return new Map([...map].map(([k, v]) => [k, [...v].sort()]));
}

// ---------- 조회 (실제 API / 가짜) ----------
type Search = (target: LawTarget, query: string, source: Source) => Promise<LawRecord[]>;

function realSearch(oc: string): Search {
  return async (target, query) => {
    const url = new URL(API_URL);
    for (const [k, v] of Object.entries({ OC: oc, target, type: "JSON", query, display: "100" })) url.searchParams.set(k, v);
    let res: Response;
    try {
      res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    } catch (e) {
      throw new Error(`연결 실패: ${(e as Error).name === "TimeoutError" ? "15초 안에 응답 없음" : (e as Error).message}`);
    }
    const text = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      // 인증 실패 등은 JSON이 아닌 안내 문구로 온다. 인증값이 섞여 있을 수 있어 지운다.
      throw new Error(`JSON이 아닌 응답: ${text.replaceAll(oc, "***").replace(/\s+/g, " ").slice(0, 120)}`);
    }
    return parseSearchResponse(target, body);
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

// ---------- 실행 ----------
type Outcome =
  | { kind: "init"; source: Source; record: LawRecord; changes: FieldChange[] }
  | { kind: "revised" | "first" | "changed"; source: Source; record: LawRecord; changes: FieldChange[] }
  | { kind: "same"; source: Source; record: LawRecord }
  | { kind: "no_id"; source: Source }
  | { kind: "skip"; source: Source; reason: string }
  | { kind: "fail"; source: Source; reason: string; candidates: string[] };

async function main() {
  const oc = process.env.LAW_API_OC ?? (MOCK ? "" : loadOc());
  if (!MOCK && !oc) {
    console.error("LAW_API_OC가 없습니다. .env.local에 국가법령정보 공동활용 인증값을 넣어 주세요 (--mock은 인증값 없이 동작).");
    process.exit(1);
  }
  const search = MOCK ? mockSearch(targets) : realSearch(oc);

  console.log(`\n[법령·고시 개정 확인] ${MOCK ? "가짜 데이터(--mock)" : "국가법령정보 Open API"} · ${APPLY && !MOCK ? "반영 모드(--apply)" : "확인 모드"}${INIT ? " · 초기화(--init)" : ""} · 대상 ${targets.length}건 · ${today}`);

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

  // ---------- 반영 ----------
  const updates = outcomes.filter(
    (o): o is Extract<Outcome, { record: LawRecord; changes: FieldChange[] }> => "changes" in o,
  );
  if (!updates.length) {
    console.log("\n반영할 변경이 없습니다.\n");
  } else if (MOCK || !APPLY) {
    console.log(`\n확인 모드라 파일을 고치지 않았습니다. 반영하려면 --apply를 붙여 다시 실행하세요 (${updates.length}건).\n`);
  } else {
    const byId = new Map(updates.map((o) => [o.source.source_id, o.record]));
    const next = sources.map((s) => {
      const r = byId.get(s.source_id);
      return r ? { ...s, law_id: s.law_id || r.id, api_latest: toApiLatest(r, today) } : s;
    });
    SourcesFileSchema.parse(next);
    writeFileSync(SOURCES_PATH, JSON.stringify(next, null, 2) + "\n", "utf8");
    console.log(`\ndata/sources.json에 ${updates.length}건을 반영했습니다. npm run validate로 확인하세요.\n`);
  }

  if (outcomes.some((o) => o.kind === "fail")) process.exitCode = 1;
}

function loadOc(): string {
  try {
    process.loadEnvFile(path.join(ROOT, ".env.local"));
  } catch {
    /* .env.local이 없으면 환경 변수만 본다 */
  }
  return process.env.LAW_API_OC ?? "";
}

function upcomingSourceIds(): Set<string> {
  try {
    const items = JSON.parse(readFileSync(path.join(ROOT, "data", "upcoming.json"), "utf8")) as { source_id: string }[];
    return new Set(items.map((x) => x.source_id));
  } catch {
    return new Set();
  }
}

function label(s: Source) {
  return `${s.source_id} — ${queryName(s.name)}`;
}

type WithChanges = Extract<Outcome, { changes: FieldChange[] }>;

function report(outcomes: Outcome[]) {
  const usedBy = criteriaUsing();
  const section = (title: string, xs: Outcome[], line: (o: Outcome) => string[]) => {
    if (!xs.length) return;
    console.log(`\n[${title}] ${xs.length}건`);
    for (const o of xs) for (const l of line(o)) console.log(l);
  };
  const changeLines = (changes: FieldChange[]) => changes.map((c) => `    ${c.field}: ${c.before} → ${c.after}`);
  const upcomingIds = upcomingSourceIds();
  const upcoming = (r: LawRecord, s: Source) =>
    r.effective_on > today
      ? upcomingIds.has(s.source_id)
        ? `    ※ 시행 예정(${r.effective_on}) — data/upcoming.json에 이미 있음, 내용이 맞는지 확인`
        : `    ※ 시행 예정(${r.effective_on}) — data/upcoming.json에 추가할지 검토`
      : null;
  const of = (kind: Outcome["kind"]) => outcomes.filter((o) => o.kind === kind);

  section("개정 감지", of("revised"), (o) => {
    const r = (o as WithChanges).record;
    const ids = usedBy.get(o.source.source_id) ?? [];
    return [
      `  ● ${label(o.source)} (${r.revision})`,
      ...changeLines((o as WithChanges).changes),
      `    영향 기준 항목: ${ids.length ? ids.join(", ") : "(없음)"} — 원문을 확인한 뒤 사람이 기준표를 고치세요`,
      ...[upcoming(r, o.source)].filter((x): x is string => !!x),
    ];
  });
  section("값 변경 (개정 아님)", of("changed"), (o) => [
    `  ● ${label(o.source)}`,
    ...changeLines((o as WithChanges).changes),
  ]);
  section("law_id 초기화 (--init)", of("init"), (o) => {
    const r = (o as WithChanges).record;
    return [
      `  ● ${label(o.source)} → law_id ${r.id} (${r.name})`,
      `    공포·발령 ${r.announced_on} 제${r.number}호 · 시행 ${r.effective_on} · ${r.revision}`,
      ...[upcoming(r, o.source)].filter((x): x is string => !!x),
    ];
  });
  section("처음 기록 (저장된 api_latest 없음)", of("first"), (o) => {
    const r = (o as WithChanges).record;
    return [`  ● ${label(o.source)}: 공포·발령 ${r.announced_on} · 시행 ${r.effective_on} · ${r.revision}`, ...[upcoming(r, o.source)].filter((x): x is string => !!x)];
  });
  section("변경 없음", of("same"), (o) => [`  · ${label(o.source)}`]);
  section("law_id 없음", of("no_id"), (o) => [`  · ${label(o.source)} — --init으로 채우세요`]);
  section("건너뜀", of("skip"), (o) => [`  · ${label(o.source)}: ${(o as Extract<Outcome, { kind: "skip" }>).reason}`]);
  section("확인 실패", of("fail"), (o) => {
    const f = o as Extract<Outcome, { kind: "fail" }>;
    const lines = [`  ✕ ${label(o.source)}: ${f.reason}`];
    const networkError = /^(연결 실패|HTTP|JSON이 아닌)/.test(f.reason);
    if (f.candidates.length) {
      lines.push(`    검색 결과: ${f.candidates.join(" / ")}`);
      lines.push(`    → 이름이 조금 다른 항목이 검색됩니다. 공식 명칭이 맞는지 확인하고 sources.json의 name을 고친 뒤 다시 실행하세요.`);
    } else if (o.source.type === "notice" && !networkError) {
      lines.push(`    → 이 고시는 API 검색으로 확인되지 않습니다. sources.json에서 watch를 "manual"로 바꾸는 것을 검토하세요.`);
    }
    return lines;
  });
}

main().catch((e) => {
  console.error(`오류: ${(e as Error).message}`);
  process.exit(1);
});
