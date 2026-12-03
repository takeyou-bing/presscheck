import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { getCriteriaFor } from "./criteria-data";
import type { ReviewFinding } from "./review-prompt";
import { findCandidates } from "./rules";
import { locateQuote, verifyFindings } from "./verify";

function f(quote: string, criterion_id: string, risk: ReviewFinding["risk"] = "high"): ReviewFinding {
  return { quote, criterion_id, risk, reason: "이유", suggestion: `수정(${criterion_id})`, explanation: "설명" };
}

const TEXT =
  "하루 두 잔이면 당뇨와 고혈압을 예방할 수 있다.\n식사 후 마시면 체지방을 태워 주는 효과도 있다. 구수한 맛과 국내산 보리 100%가 특징이다.";

function run(findings: ReviewFinding[], text = TEXT) {
  const candidates = findCandidates(text, getCriteriaFor("food"));
  return { candidates, result: verifyFindings({ text, industry: "food", findings, candidates }) };
}

describe("locateQuote", () => {
  test("글자 그대로 찾는다", () => {
    const pos = locateQuote(TEXT, "당뇨와 고혈압을 예방할 수 있다");
    assert.ok(pos);
    assert.equal(TEXT.slice(pos.start, pos.end), "당뇨와 고혈압을 예방할 수 있다");
  });

  test("띄어쓰기·줄바꿈 차이는 허용하고 원문 범위를 돌려준다", () => {
    const pos = locateQuote(TEXT, "예방할수 있다. 식사 후");
    assert.ok(pos);
    assert.equal(TEXT.slice(pos.start, pos.end), "예방할 수 있다.\n식사 후");
  });

  test("글자가 다르면 찾지 않는다", () => {
    assert.equal(locateQuote(TEXT, "당뇨를 예방합니다"), null);
    assert.equal(locateQuote(TEXT, "   "), null);
  });

  test("이미 쓴 위치는 건너뛰고 다음 위치를 찾는다", () => {
    const t = "최고의 맛, 최고의 향";
    const first = locateQuote(t, "최고의");
    assert.deepEqual(first, { start: 0, end: 3 });
    assert.deepEqual(locateQuote(t, "최고의", [first!]), { start: 7, end: 10 });
  });
});

describe("verifyFindings", () => {
  test("기준표에 없는 id, 다른 업종 id, 원문에 없는 인용은 빼고 건수를 기록한다", () => {
    const { result } = run([
      f("당뇨와 고혈압을 예방할 수 있다", "FOOD-01"),
      f("체지방을 태워 주는", "FOOD-99"),
      f("체지방을 태워 주는", "COS-02"),
      f("암을 치료합니다", "FOOD-01"),
    ]);
    assert.equal(result.findings.length, 1);
    assert.equal(result.removed.count, 3);
    assert.deepEqual(
      result.removed.items.map((r) => r.reason),
      ["unknown_criterion", "unknown_criterion", "quote_not_found"],
    );
  });

  test("공백이 다른 인용도 통과시키고, quote는 원문 그대로 다시 잘라 둔다", () => {
    const { result } = run([f("체지방을  태워주는 효과", "FOOD-03")]);
    assert.equal(result.findings.length, 1);
    assert.equal(result.findings[0].quote, "체지방을 태워 주는 효과");
    assert.equal(TEXT.slice(result.findings[0].start, result.findings[0].end), result.findings[0].quote);
  });

  test("금지어 후보와 같은 위치면 출처에 rule을 붙이고, 기준 정보를 채운다", () => {
    const { result } = run([f("당뇨와 고혈압을 예방할 수 있다", "FOOD-01")]);
    const [v] = result.findings;
    assert.deepEqual(v.sources, ["ai", "rule"]);
    assert.ok(v.rule_matches.some((m) => m.match === "당뇨"));
    assert.equal(v.category, "질병 예방·치료 효능 표시");
    assert.equal(v.id, "F1");
  });

  test("금지어 후보가 없는 위치면 출처는 ai뿐", () => {
    const text = "아침마다 한 포씩 챙기면 감기 걱정 없이 겨울을 날 수 있다.";
    const { result } = run([f("감기 걱정 없이 겨울을 날 수 있다", "FOOD-01")], text);
    assert.deepEqual(result.findings[0].sources, ["ai"]);
  });

  test("AI가 지적하지 않은 금지어 후보는 최종 결과에서 빼고 dismissed_candidates로 남긴다", () => {
    const { candidates, result } = run([f("당뇨와 고혈압을 예방할 수 있다", "FOOD-01")]);
    const dismissed = result.dismissed_candidates.map((c) => c.match);
    assert.ok(dismissed.includes("체지방"), "AI가 지적하지 않은 체지방 후보");
    assert.ok(!dismissed.includes("당뇨"));
    assert.equal(result.dismissed_candidates.length + result.findings[0].rule_matches.length, candidates.length);
  });

  test("위치가 겹치는 AI 결과는 위험도 높은 것 하나로 합친다", () => {
    const { result } = run([
      f("체지방을 태워 주는 효과", "FOOD-07", "medium"),
      f("체지방을 태워 주는", "FOOD-03", "high"),
      f("당뇨와 고혈압을 예방할 수 있다", "FOOD-01", "high"),
    ]);
    assert.equal(result.findings.length, 2);
    assert.equal(result.merged_count, 1);
    const fat = result.findings.find((x) => x.quote.includes("체지방"))!;
    assert.equal(fat.criterion_id, "FOOD-03");
    assert.deepEqual(fat.related_criterion_ids, ["FOOD-07"]);
    assert.deepEqual(
      result.findings.map((x) => x.id),
      ["F1", "F2"],
    );
    assert.ok(result.findings[0].start < result.findings[1].start, "원문 위치 순");
  });

  test("AI 결과가 없으면 모든 후보가 dismissed", () => {
    const { candidates, result } = run([]);
    assert.equal(result.findings.length, 0);
    assert.equal(result.dismissed_candidates.length, candidates.length);
    assert.equal(result.removed.count, 0);
  });
});
