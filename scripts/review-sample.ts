/**
 * 시험 자료 몇 건으로 AI 검수를 실제 호출해 본다: npm run review:sample [-- EVAL-FOOD-02 EVAL-COS-03]
 * 인자를 주지 않으면 EVAL-FOOD-02(금지어 없이 암시)와 EVAL-COS-03(문제없음, 예외 표현만) 2건.
 * 가상 시험 자료만 출력한다. 실제 사용자 보도자료에는 쓰지 않는다.
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { EvalCaseSchema } from "../lib/eval-cases";
import { reviewPressRelease } from "../lib/review";

const ROOT = path.resolve(__dirname, "..");
process.loadEnvFile(path.join(ROOT, ".env.local"));

const ids = process.argv.slice(2).length ? process.argv.slice(2) : ["EVAL-FOOD-02", "EVAL-COS-03"];
const dir = path.join(ROOT, "eval", "cases");
const all = readdirSync(dir)
  .filter((f) => f.endsWith(".json"))
  .map((f) => EvalCaseSchema.parse(JSON.parse(readFileSync(path.join(dir, f), "utf8"))));

async function main() {
  for (const id of ids) {
    const c = all.find((x) => x.id === id);
    if (!c) {
      console.log(`\n${id}: 시험 자료 없음`);
      continue;
    }
    const r = await reviewPressRelease({ industry: c.industry, text: c.text });
    console.log(`\n=== ${c.id} (${c.industry}, ${c.type}) ${c.title}`);
    console.log(`model=${r.model} effort=${r.effort ?? "(기본)"} time=${r.duration_ms}ms candidates=${r.candidates.length}`);
    if (r.usage) {
      const u = r.usage;
      console.log(
        `tokens: input ${u.input_tokens} (cached ${u.cached_input_tokens}), output ${u.output_tokens} (reasoning ${u.reasoning_tokens})`,
      );
    }
    if (!r.ok) {
      console.log(`오류 [${r.error.kind}] ${r.error.message}`);
      continue;
    }
    console.log(`summary: ${r.summary}`);
    console.log(`findings ${r.findings.length}건`);
    for (const f of r.findings) {
      const inText = c.text.includes(f.quote) ? "원문 일치" : "원문 불일치!";
      console.log(`- [${f.criterion_id} / ${f.risk}] "${f.quote}" (${inText})`);
      console.log(`    이유: ${f.reason}`);
      console.log(`    수정안: ${f.suggestion}`);
      console.log(`    설명: ${f.explanation}`);
    }
    const expected = c.expected.map((e) => {
      const hit = r.findings.some(
        (f) => (f.quote.includes(e.quote) || e.quote.includes(f.quote)) && e.criterion_ids.includes(f.criterion_id),
      );
      return `${hit ? "O" : "X"} ${e.criterion_ids.join("/")} "${e.quote}"`;
    });
    if (expected.length) console.log(`정답 대조:\n  ${expected.join("\n  ")}`);
    const fp = r.findings.filter((f) => c.clean_phrases.some((p) => p.includes(f.quote) || f.quote.includes(p)));
    console.log(`clean_phrases를 지적한 건수(오탐): ${fp.length}`);
  }
}

main();
