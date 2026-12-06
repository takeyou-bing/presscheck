/**
 * 가이드라인 확인 알림: npm run guideline:reminder -- [--out=파일]
 *
 * data/sources.json에서 watch가 "manual"인 출처(API로 개정을 감시할 수 없는 가이드라인 등)의
 * 이름·링크·마지막 확인일(last_checked)을 "가이드라인 확인 필요" 이슈 본문(마크다운)으로 만든다.
 * GitHub Actions(.github/workflows/guideline-reminder.yml)가 매월 1일 이 본문으로 이슈를 연다.
 * --out이 없으면 화면에 출력한다. GITHUB_OUTPUT이 있으면 title과 count를 쓴다.
 */
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { SourcesFileSchema, TODO_MARK } from "../lib/criteria";

const ROOT = path.resolve(__dirname, "..");
const out = process.argv.slice(2).find((a) => a.startsWith("--out="))?.slice("--out=".length);
const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });

const sources = SourcesFileSchema.parse(JSON.parse(readFileSync(path.join(ROOT, "data", "sources.json"), "utf8")));
const manual = sources.filter((s) => s.watch === "manual");

const daysSince = (iso: string) => Math.floor((Date.parse(today) - Date.parse(iso)) / 86_400_000);
const ago = (d: string) => (d === TODO_MARK ? "확인 기록 없음" : `${daysSince(d)}일 전`);

const title = `가이드라인 확인 필요 (${today.slice(0, 7)})`;
const body = [
  `## ${title}`,
  "",
  "API로 개정을 감시할 수 없는 출처(`watch: \"manual\"`)입니다. 아래 링크에서 새 판(개정판·개정 안내)이 나왔는지 확인해 주세요.",
  "",
  "| 출처 | 링크 | 마지막 확인일 |",
  "|---|---|---|",
  ...manual.map((s) => `| ${s.name} (\`${s.source_id}\`) | ${s.url || "(링크 없음)"} | ${s.last_checked} (${ago(s.last_checked)}) |`),
  "",
  "### 확인한 뒤",
  "",
  "1. 바뀐 것이 없으면 `data/sources.json`에서 그 출처의 `last_checked`만 확인한 날짜(YYYY-MM-DD)로 고칩니다.",
  "2. 새 판이 나왔으면 `name`·`url`도 고치고, 그 출처를 쓰는 기준 항목(`data/criteria`의 예시·예외 `source_id`)을 원문과 대조해 고친 뒤 각 항목의 `checked_at`도 고칩니다.",
  "3. `npm run validate`로 확인하고 PR로 올린 뒤 이 이슈를 닫습니다.",
  "",
  "자세한 방법은 README의 \"가이드라인 확인 알림\"을 보세요.",
  "",
].join("\n");

if (out) writeFileSync(path.resolve(out), body, "utf8");
else console.log(body);

if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `title=${title}\ncount=${manual.length}\n`);
