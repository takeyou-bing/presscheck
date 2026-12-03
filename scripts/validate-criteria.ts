/**
 * 검수 기준표 검증: npm run validate
 * - data/criteria/*.json 과 data/sources.json 스키마 검사
 * - 기준 id 중복 검사 (모든 파일 통틀어)
 * - source_id 연결 검사 (항목·예시·예외), 항목 source_type과 출처 type 일치 검사
 * - data/upcoming.json 스키마·source_id·affects(기준 id) 연결 검사
 * - 남은 "TODO-확인" 개수 출력
 * 오류가 있으면 exit code 1. TODO는 오류가 아니라 보고만 한다.
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import type { ZodError } from "zod";
import {
  CriteriaFileSchema,
  SourcesFileSchema,
  UpcomingFileSchema,
  TODO_MARK,
  type CriteriaFile,
  type Source,
} from "../lib/criteria";

const ROOT = path.resolve(__dirname, "..");
const CRITERIA_DIR = path.join(ROOT, "data", "criteria");
const SOURCES_PATH = path.join(ROOT, "data", "sources.json");
const UPCOMING_PATH = path.join(ROOT, "data", "upcoming.json");

const errors: string[] = [];
const warnings: string[] = [];

function formatZod(file: string, err: ZodError) {
  for (const issue of err.issues) {
    errors.push(`${file}: [${issue.path.join(".") || "(root)"}] ${issue.message}`);
  }
}

function readJson(filePath: string): unknown {
  const rel = path.relative(ROOT, filePath);
  try {
    return JSON.parse(readFileSync(filePath, "utf8"));
  } catch (e) {
    errors.push(`${rel}: JSON 파싱 실패 — ${(e as Error).message}`);
    return undefined;
  }
}

/** 객체 안의 문자열 값에서 TODO 표시를 세고, 필드명별로 모은다. */
function countTodos(value: unknown, field: string, acc: Map<string, number>) {
  if (typeof value === "string") {
    const n = value.split(TODO_MARK).length - 1;
    if (n > 0) acc.set(field, (acc.get(field) ?? 0) + n);
  } else if (Array.isArray(value)) {
    for (const v of value) countTodos(v, field, acc);
  } else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      // 예시 객체의 text 등은 상위 필드명(bad_examples 등)으로 묶는다.
      const key = ["text", "source_id"].includes(k) && field ? field : k;
      countTodos(v, key, acc);
    }
  }
}

// ---------- sources.json ----------
const sourcesRaw = readJson(SOURCES_PATH);
const sources = new Map<string, Source>();
const sourceTodos = new Map<string, number>();
if (sourcesRaw !== undefined) {
  const parsed = SourcesFileSchema.safeParse(sourcesRaw);
  if (!parsed.success) formatZod("data/sources.json", parsed.error);
  else {
    for (const s of parsed.data) {
      if (sources.has(s.source_id)) errors.push(`data/sources.json: source_id 중복 — ${s.source_id}`);
      sources.set(s.source_id, s);
      const expectedWatch = s.type === "guideline" ? "manual" : "api";
      if (s.watch !== expectedWatch) {
        warnings.push(`data/sources.json: ${s.source_id}의 watch가 ${s.watch} (보통 ${s.type}는 ${expectedWatch})`);
      }
    }
  }
  countTodos(sourcesRaw, "", sourceTodos);
}

// ---------- data/criteria/*.json ----------
const files = readdirSync(CRITERIA_DIR).filter((f) => f.endsWith(".json")).sort();
const seenIds = new Map<string, string>();
const usedSources = new Set<string>();
const todoByFile = new Map<string, Map<string, number>>();
const summary: { file: string; industry: string; count: number }[] = [];

for (const file of files) {
  const rel = `data/criteria/${file}`;
  const raw = readJson(path.join(CRITERIA_DIR, file));
  if (raw === undefined) continue;

  const todos = new Map<string, number>();
  countTodos(raw, "", todos);
  todoByFile.set(rel, todos);

  const parsed = CriteriaFileSchema.safeParse(raw);
  if (!parsed.success) {
    formatZod(rel, parsed.error);
    continue;
  }
  const data: CriteriaFile = parsed.data;
  summary.push({ file: rel, industry: data.industry, count: data.items.length });

  if (path.basename(file, ".json") !== data.industry) {
    warnings.push(`${rel}: 파일명과 industry(${data.industry})가 다릅니다`);
  }

  for (const item of data.items) {
    const where = `${rel} ${item.id}`;
    const prev = seenIds.get(item.id);
    if (prev) errors.push(`${where}: id 중복 (이미 ${prev}에 있음)`);
    else seenIds.set(item.id, rel);

    const src = sources.get(item.source_id);
    if (!src) errors.push(`${where}: source_id "${item.source_id}"가 sources.json에 없습니다`);
    else {
      usedSources.add(item.source_id);
      if (src.type !== item.source_type) {
        errors.push(`${where}: source_type(${item.source_type})이 출처 type(${src.type})과 다릅니다`);
      }
    }

    for (const field of ["bad_examples", "good_examples", "exceptions"] as const) {
      item[field].forEach((ex, i) => {
        if (ex.source_id === null) return;
        if (!sources.has(ex.source_id)) {
          errors.push(`${where}: ${field}[${i}].source_id "${ex.source_id}"가 sources.json에 없습니다`);
        } else usedSources.add(ex.source_id);
      });
    }
  }
}

// ---------- data/upcoming.json ----------
const upcomingRaw = readJson(UPCOMING_PATH);
let upcomingCount = 0;
if (upcomingRaw !== undefined) {
  const parsed = UpcomingFileSchema.safeParse(upcomingRaw);
  if (!parsed.success) formatZod("data/upcoming.json", parsed.error);
  else {
    upcomingCount = parsed.data.length;
    const upIds = new Set<string>();
    for (const up of parsed.data) {
      const where = `data/upcoming.json ${up.id}`;
      if (upIds.has(up.id)) errors.push(`${where}: id 중복`);
      upIds.add(up.id);
      if (!sources.has(up.source_id)) errors.push(`${where}: source_id "${up.source_id}"가 sources.json에 없습니다`);
      else usedSources.add(up.source_id);
      for (const target of up.affects) {
        if (!seenIds.has(target)) errors.push(`${where}: affects의 "${target}"가 기준표에 없습니다`);
      }
    }
  }
}

for (const id of sources.keys()) {
  if (!usedSources.has(id)) warnings.push(`data/sources.json: ${id}는 기준 항목이나 시행 예정 규제에서 쓰이지 않습니다`);
}

// ---------- 출력 ----------
console.log("\n[기준표]");
for (const s of summary) console.log(`  ${s.file.padEnd(28)} ${s.industry.padEnd(10)} 항목 ${s.count}개`);
console.log(`  합계 ${summary.reduce((a, s) => a + s.count, 0)}개, 출처 ${sources.size}개, 시행 예정 규제 ${upcomingCount}개`);

console.log(`\n[남은 ${TODO_MARK}]`);
let todoTotal = 0;
const printTodos = (label: string, m: Map<string, number>) => {
  const n = [...m.values()].reduce((a, b) => a + b, 0);
  todoTotal += n;
  const detail = [...m.entries()].map(([k, v]) => `${k} ${v}`).join(", ");
  console.log(`  ${label.padEnd(28)} ${String(n).padStart(3)}개${detail ? `  (${detail})` : ""}`);
};
for (const [file, m] of todoByFile) printTodos(file, m);
printTodos("data/sources.json", sourceTodos);
console.log(`  합계 ${todoTotal}개`);

if (warnings.length) {
  console.log("\n[경고]");
  for (const w of warnings) console.log(`  - ${w}`);
}
if (errors.length) {
  console.log("\n[오류]");
  for (const e of errors) console.log(`  - ${e}`);
  console.log(`\n검증 실패: 오류 ${errors.length}개\n`);
  process.exit(1);
}
console.log("\n검증 통과 (스키마·id 중복·source_id 연결)\n");
