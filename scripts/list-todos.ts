/**
 * 남은 "TODO-확인" 위치를 항목 단위로 출력한다: npm run todo [-- <필터>]
 *   npm run todo                 전체
 *   npm run todo -- food         파일명에 food가 들어간 기준표만
 *   npm run todo -- FOOD-01      해당 기준 항목만
 *   npm run todo -- sources      data/sources.json만
 * 읽기 전용 스크립트이며 파일을 바꾸지 않는다.
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { TODO_MARK } from "../lib/criteria";

const ROOT = path.resolve(__dirname, "..");
const filter = process.argv[2]?.trim();

type Hit = { file: string; owner: string; field: string; text: string };
const hits: Hit[] = [];

function walk(value: unknown, file: string, owner: string, field: string) {
  if (typeof value === "string") {
    if (value.includes(TODO_MARK)) hits.push({ file, owner, field, text: value });
  } else if (Array.isArray(value)) {
    value.forEach((v, i) => walk(v, file, owner, `${field}[${i}]`));
  } else if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const nextOwner =
      typeof obj.id === "string" ? obj.id : typeof obj.source_id === "string" && !field ? obj.source_id : owner;
    for (const [k, v] of Object.entries(obj)) {
      walk(v, file, nextOwner, field ? `${field}.${k}` : k);
    }
  }
}

const criteriaDir = path.join(ROOT, "data", "criteria");
for (const f of readdirSync(criteriaDir).filter((f) => f.endsWith(".json")).sort()) {
  const data = JSON.parse(readFileSync(path.join(criteriaDir, f), "utf8"));
  for (const item of data.items ?? []) walk(item, `data/criteria/${f}`, item.id, "");
}
const sources = JSON.parse(readFileSync(path.join(ROOT, "data", "sources.json"), "utf8"));
for (const s of sources) walk(s, "data/sources.json", s.source_id, "");

const shown = filter
  ? hits.filter((h) => h.file.includes(filter) || h.owner === filter || h.owner.includes(filter))
  : hits;

let lastOwner = "";
for (const h of shown) {
  const key = `${h.file} ${h.owner}`;
  if (key !== lastOwner) {
    console.log(`\n${h.file}  ${h.owner}`);
    lastOwner = key;
  }
  const short = h.text.length > 90 ? `${h.text.slice(0, 90)}…` : h.text;
  console.log(`  - ${h.field}: ${short}`);
}
// 한 문장에 TODO가 두 번 들어간 경우도 있어 개수는 출현 횟수로 센다 (npm run validate와 같은 기준).
const count = (list: Hit[]) => list.reduce((n, h) => n + h.text.split(TODO_MARK).length - 1, 0);
console.log(
  `\n${TODO_MARK} ${count(shown)}개 (${shown.length}곳)${filter ? ` — 필터: ${filter}, 전체 ${count(hits)}개` : ""}`,
);
