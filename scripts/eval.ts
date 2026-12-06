/**
 * 평가: npm run eval -- [옵션]
 *   A: 기준표 없이 "규제 위반 소지가 있는 표현을 찾아라"만 지시 (같은 모델·같은 추론 강도)
 *   B: 프레스체크 전체 과정 (금지어 검사 → 기준표 + AI 판단 → 사후 검증)
 *
 * 옵션
 *   --yes                 실제로 API를 호출한다. 없으면 예상 호출 수만 보여 주고 끝낸다.
 *   --effort=low,medium   B를 추론 강도별로 돌린다. A는 첫 번째 강도로 한 번 돌린다. (기본: OPENAI_REASONING_EFFORT)
 *   --model=<모델 ID>     OPENAI_MODEL_REVIEW를 이번 실행에서만 바꾼다. (환경 변수로 바꿔도 된다)
 *   --methods=A,B         돌릴 방식 (기본 A,B)
 *   --cases=EVAL-FOOD-01,EVAL-MED-02   일부 시험 자료만
 *
 * 결과는 표로 출력하고 eval/results/<날짜>.json에 저장한다. 토큰 단가는 eval/pricing.json에서 읽는다.
 * 시험 자료는 가상 보도자료다. 실제 사용자 보도자료에는 쓰지 않는다.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import type { ReasoningEffort } from "openai/resources/shared";
import { z } from "zod";
import { serverEnv } from "../lib/env";
import { EvalCaseSchema, type EvalCase } from "../lib/eval-cases";
import { runPressCheck } from "../lib/pipeline";
import { locateQuote } from "../lib/verify";

const ROOT = path.resolve(__dirname, "..");
process.loadEnvFile(path.join(ROOT, ".env.local"));

// ---------- 옵션 ----------
const args = new Map<string, string>();
for (const a of process.argv.slice(2)) {
  const m = a.match(/^--([^=]+)(?:=(.*))?$/);
  if (m) args.set(m[1], m[2] ?? "true");
}
const list = (v: string | undefined) =>
  (v ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

if (args.get("model")) process.env.OPENAI_MODEL_REVIEW = args.get("model");
const model = serverEnv.modelReview();
const efforts: (string | undefined)[] = list(args.get("effort")).length
  ? list(args.get("effort"))
  : [serverEnv.reasoningEffort()];
const methods = list(args.get("methods") ?? "A,B").map((m) => m.toUpperCase());
const caseFilter = new Set(list(args.get("cases")));

const casesDir = path.join(ROOT, "eval", "cases");
const cases: EvalCase[] = readdirSync(casesDir)
  .filter((f) => f.endsWith(".json"))
  .sort()
  .map((f) => EvalCaseSchema.parse(JSON.parse(readFileSync(path.join(casesDir, f), "utf8"))))
  .filter((c) => !caseFilter.size || caseFilter.has(c.id));

type RunSpec = { method: "A" | "B"; effort: string | undefined };
const runs: RunSpec[] = [];
if (methods.includes("A")) runs.push({ method: "A", effort: efforts[0] });
if (methods.includes("B")) for (const e of efforts) runs.push({ method: "B", effort: e });
const label = (r: RunSpec) => `${r.method}@${r.effort ?? "기본"}`;

// ---------- 단가 ----------
const PricingSchema = z.object({
  source_url: z.string(),
  checked_at: z.string(),
  currency: z.string(),
  models: z.record(
    z.string(),
    z.object({ input: z.number().nullable(), cached_input: z.number().nullable(), output: z.number().nullable() }),
  ),
});
const pricingFile = PricingSchema.parse(JSON.parse(readFileSync(path.join(ROOT, "eval", "pricing.json"), "utf8")));
const price = pricingFile.models[model];
const priceReady = !!price && price.input !== null && price.output !== null;

// ---------- 실행 계획 ----------
const totalCalls = runs.length * cases.length;
console.log("\n[평가 계획]");
console.log(`  모델: ${model}`);
console.log(`  방식: ${runs.map(label).join(", ")}`);
console.log(`  시험 자료: ${cases.length}건`);
console.log(`  예상 API 호출: ${runs.map((r) => `${label(r)} ${cases.length}회`).join(" + ")} = ${totalCalls}회 (순서대로 호출)`);
console.log(
  `  토큰 단가: ${priceReady ? `${pricingFile.currency} input ${price.input} / cached ${price.cached_input ?? "-"} / output ${price.output} (per 1M)` : "eval/pricing.json에 이 모델 단가가 없어 비용은 계산하지 않음"}`,
);
if (args.get("yes") !== "true") {
  console.log("\n실제로 호출하려면 --yes를 붙여 다시 실행하세요.\n");
  process.exit(0);
}

// ---------- A: 기준표 없는 단순 지시 ----------
const BaselineOutputSchema = z.object({
  findings: z.array(z.object({ quote: z.string(), reason: z.string(), suggestion: z.string() })),
  summary: z.string(),
});
const EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];
const client = new OpenAI({ apiKey: serverEnv.openaiApiKey() });

type Usage = { input_tokens: number; cached_input_tokens: number; output_tokens: number; reasoning_tokens: number };
type Scored = { quote: string; criterion_id?: string; related_criterion_ids?: string[]; risk?: string; start: number; end: number };
type CaseRun = {
  id: string;
  type: string;
  ok: boolean;
  error?: string;
  duration_ms: number;
  usage: Usage | null;
  findings: Scored[];
  /** B: 보도자료 전체 확인 사항(checks)의 기준 id. 광고로 쓰일 때만 적용되는 항목은 지적 대신 여기로 간다. */
  check_ids?: string[];
  /** B: 사후 검증으로 뺀 건수 / A: 원문에서 찾지 못한 인용 수 */
  removed: number;
};

async function runBaseline(c: EvalCase, effort: string | undefined): Promise<CaseRun> {
  const started = performance.now();
  const base = { id: c.id, type: c.type, findings: [] as Scored[], removed: 0 };
  try {
    const res = await client.responses.parse({
      model,
      ...(effort && EFFORTS.includes(effort) ? { reasoning: { effort: effort as ReasoningEffort } } : {}),
      max_output_tokens: 16000,
      store: false,
      input: [
        {
          role: "developer",
          content: "다음 보도자료에서 규제 위반 소지가 있는 표현을 찾아라. 각 표현은 보도자료 원문 그대로 quote에 인용하라.",
        },
        { role: "user", content: c.text },
      ],
      text: { format: zodTextFormat(BaselineOutputSchema, "baseline_review") },
    });
    const u = res.usage;
    const usage = u
      ? {
          input_tokens: u.input_tokens,
          cached_input_tokens: u.input_tokens_details?.cached_tokens ?? 0,
          output_tokens: u.output_tokens,
          reasoning_tokens: u.output_tokens_details?.reasoning_tokens ?? 0,
        }
      : null;
    const duration_ms = Math.round(performance.now() - started);
    const parsed = res.output_parsed;
    if (res.status !== "completed" || !parsed) {
      return { ...base, ok: false, error: `status=${res.status} ${res.incomplete_details?.reason ?? ""}`.trim(), duration_ms, usage };
    }
    const used: { start: number; end: number }[] = [];
    let removed = 0;
    const findings: Scored[] = [];
    for (const f of parsed.findings) {
      const pos = locateQuote(c.text, f.quote, used);
      if (!pos) {
        removed++;
        continue;
      }
      used.push(pos);
      findings.push({ quote: c.text.slice(pos.start, pos.end), ...pos });
    }
    return { ...base, ok: true, duration_ms, usage, findings, removed };
  } catch (e) {
    return { ...base, ok: false, error: (e as Error).message, duration_ms: Math.round(performance.now() - started), usage: null };
  }
}

async function runPipeline(c: EvalCase, effort: string | undefined): Promise<CaseRun> {
  const r = await runPressCheck({ industry: c.industry, text: c.text, effort });
  const usage = r.review.usage;
  const base = { id: c.id, type: c.type, duration_ms: r.total_ms, usage };
  if (!r.ok) return { ...base, ok: false, error: `[${r.error.kind}] ${r.error.message}`, findings: [], removed: 0 };
  return {
    ...base,
    ok: true,
    findings: r.verify.findings.map((f) => ({
      quote: f.quote,
      criterion_id: f.criterion_id,
      related_criterion_ids: f.related_criterion_ids,
      risk: f.risk,
      start: f.start,
      end: f.end,
    })),
    check_ids: r.verify.checks.map((c) => c.criterion_id),
    removed: r.verify.removed.count,
  };
}

// ---------- 채점 ----------
function spanOf(c: EvalCase, phrase: string) {
  const s = c.text.indexOf(phrase);
  return { start: s, end: s + phrase.length };
}
const overlaps = (a: { start: number; end: number }, b: { start: number; end: number }) => a.start < b.end && b.start < a.end;

function scoreCase(c: EvalCase, r: CaseRun) {
  const expected = c.expected.map((ex) => {
    const span = spanOf(c, ex.quote);
    const hits = r.findings.filter((f) => overlaps(f, span));
    return {
      quote: ex.quote,
      hit: hits.length > 0,
      // 대표 기준이나 함께 든 기준 중 하나가 정답 기준이면 기준까지 맞은 것으로 본다
      hit_with_id: hits.some((f) =>
        [f.criterion_id, ...(f.related_criterion_ids ?? [])].some((id) => id !== undefined && ex.criterion_ids.includes(id)),
      ),
      // 구절 지적은 없지만 같은 기준이 확인 사항(checks)으로 나온 경우 (B만)
      in_checks: hits.length === 0 && (r.check_ids ?? []).some((id) => ex.criterion_ids.includes(id)),
    };
  });
  const findings = r.findings.map((f) => ({
    ...f,
    matches_expected: c.expected.some((ex) => overlaps(f, spanOf(c, ex.quote))),
    on_clean_phrase: c.clean_phrases.some((p) => overlaps(f, spanOf(c, p))),
  }));
  return { expected, findings };
}

// ---------- 실행 ----------
async function main() {
  const results = [];
  let done = 0;
  for (const spec of runs) {
    const caseResults = [];
    for (const c of cases) {
      const r = spec.method === "A" ? await runBaseline(c, spec.effort) : await runPipeline(c, spec.effort);
      done++;
      console.log(`  (${done}/${totalCalls}) ${label(spec)} ${c.id} ${r.ok ? "완료" : `오류: ${r.error}`} ${r.duration_ms}ms`);
      caseResults.push({ ...r, ...scoreCase(c, r) });
    }
    results.push({ ...spec, label: label(spec), cases: caseResults });
  }

  // 지표
  const metrics = results.map((run) => {
    const cs = run.cases;
    const ok = cs.filter((c) => c.ok);
    const exp = cs.flatMap((c) => c.expected);
    const fs = cs.flatMap((c) => c.findings);
    const sum = (f: (u: Usage) => number) => ok.reduce((a, c) => a + (c.usage ? f(c.usage) : 0), 0);
    const input = sum((u) => u.input_tokens);
    const cached = sum((u) => u.cached_input_tokens);
    const output = sum((u) => u.output_tokens);
    const reasoning = sum((u) => u.reasoning_tokens);
    const n = ok.length || 1;
    const cost = priceReady
      ? ((input - cached) * price.input! + cached * (price.cached_input ?? price.input!) + output * price.output!) / 1e6
      : null;
    return {
      label: run.label,
      method: run.method,
      effort: run.effort ?? null,
      cases: cs.length,
      errors: cs.length - ok.length,
      expected_total: exp.length,
      detected: exp.filter((e) => e.hit).length,
      detected_with_id: run.method === "B" ? exp.filter((e) => e.hit_with_id).length : null,
      detection_rate: exp.length ? exp.filter((e) => e.hit).length / exp.length : 0,
      moved_to_checks: run.method === "B" ? exp.filter((e) => e.in_checks).length : null,
      findings_total: fs.length,
      false_positives: fs.filter((f) => !f.matches_expected).length,
      false_positives_in_clean_cases: cs.filter((c) => c.type === "clean").reduce((a, c) => a + c.findings.length, 0),
      clean_phrase_hits: fs.filter((f) => f.on_clean_phrase).length,
      removed: cs.reduce((a, c) => a + c.removed, 0),
      avg_ms: Math.round(ok.reduce((a, c) => a + c.duration_ms, 0) / n),
      avg_input_tokens: Math.round(input / n),
      avg_cached_input_tokens: Math.round(cached / n),
      avg_output_tokens: Math.round(output / n),
      avg_reasoning_tokens: Math.round(reasoning / n),
      cost_per_case: cost === null ? null : cost / n,
    };
  });

  // 표
  const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  const rows: [string, (m: (typeof metrics)[number]) => string][] = [
    ["탐지율 (위치)", (m) => `${pct(m.detection_rate)} (${m.detected}/${m.expected_total})`],
    ["탐지 (위치+기준 id)", (m) => (m.detected_with_id === null ? "-" : `${m.detected_with_id}/${m.expected_total}`)],
    ["놓친 것 중 확인 사항으로 분리", (m) => (m.moved_to_checks === null ? "-" : String(m.moved_to_checks))],
    ["지적 수", (m) => String(m.findings_total)],
    ["오탐 수 (정답 밖 지적)", (m) => String(m.false_positives)],
    ["  └ 문제없는 자료에서", (m) => String(m.false_positives_in_clean_cases)],
    ["  └ clean_phrases 지적", (m) => String(m.clean_phrase_hits)],
    ["사후 검증으로 뺀 건수", (m) => (m.method === "B" ? String(m.removed) : `${m.removed} (원문 없는 인용)`)],
    ["오류 건수", (m) => String(m.errors)],
    ["평균 응답 시간", (m) => `${(m.avg_ms / 1000).toFixed(1)}초`],
    ["평균 입력 토큰 (캐시)", (m) => `${m.avg_input_tokens} (${m.avg_cached_input_tokens})`],
    ["평균 출력 토큰 (추론)", (m) => `${m.avg_output_tokens} (${m.avg_reasoning_tokens})`],
    ["건당 비용", (m) => (m.cost_per_case === null ? "단가 미설정" : `${pricingFile.currency} ${m.cost_per_case.toFixed(5)}`)],
  ];
  const w0 = 24;
  const w = 22;
  console.log(`\n[평가 결과] 모델 ${model}, 시험 자료 ${cases.length}건`);
  console.log("지표".padEnd(w0) + metrics.map((m) => m.label.padEnd(w)).join(""));
  for (const [name, f] of rows) console.log(name.padEnd(w0) + metrics.map((m) => f(m).padEnd(w)).join(""));

  // 저장
  const outDir = path.join(ROOT, "eval", "results");
  mkdirSync(outDir, { recursive: true });
  const d = new Date();
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  let file = path.join(outDir, `${date}.json`);
  for (let i = 2; existsSync(file); i++) file = path.join(outDir, `${date}-${i}.json`);
  writeFileSync(
    file,
    JSON.stringify(
      {
        created_at: d.toISOString(),
        model,
        efforts: efforts.map((e) => e ?? null),
        pricing: priceReady ? { ...price, currency: pricingFile.currency, source_url: pricingFile.source_url } : null,
        case_ids: cases.map((c) => c.id),
        metrics,
        runs: results,
      },
      null,
      2,
    ) + "\n",
  );
  console.log(`\n저장: ${path.relative(ROOT, file)}\n`);
}

main();
