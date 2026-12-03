import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { ReviewFinding } from "./review-prompt";
import { reviseText } from "./revise";
import { verifyFindings } from "./verify";

describe("reviseText", () => {
  const text = "당뇨를 예방하는 차. 체지방을 태우는 차. 구수한 맛.";

  test("여러 위치를 뒤에서부터 바꿔 앞쪽 위치가 밀리지 않는다", () => {
    const a = text.indexOf("당뇨를 예방하는");
    const b = text.indexOf("체지방을 태우는");
    const r = reviseText(text, [
      { start: a, end: a + "당뇨를 예방하는".length, suggestion: "구수하게 즐기는" },
      { start: b, end: b + "체지방을 태우는".length, suggestion: "식후에 마시기 좋은" },
    ]);
    assert.equal(r.revised_text, "구수하게 즐기는 차. 식후에 마시기 좋은 차. 구수한 맛.");
    assert.equal(r.applied, 2);
    assert.equal(r.skipped, 0);
  });

  test("입력 순서와 상관없이 같은 결과", () => {
    const reps = [
      { start: 0, end: 2, suggestion: "가나다라" },
      { start: 11, end: 14, suggestion: "X" },
    ];
    assert.equal(reviseText(text, reps).revised_text, reviseText(text, [...reps].reverse()).revised_text);
  });

  test("겹치거나 잘못된 위치는 건너뛰고 건수를 센다", () => {
    const r = reviseText(text, [
      { start: 0, end: 8, suggestion: "A" },
      { start: 4, end: 10, suggestion: "B" },
      { start: 5, end: 2, suggestion: "C" },
      { start: 0, end: 999, suggestion: "D" },
    ]);
    assert.equal(r.applied, 1);
    assert.equal(r.skipped, 3);
  });

  test("바꿀 것이 없으면 원문 그대로", () => {
    assert.deepEqual(reviseText(text, []), { revised_text: text, applied: 0, skipped: 0 });
  });

  test("verifyFindings 결과로 수정본을 만든다 (AI 재호출 없음)", () => {
    const original = "하루 두 잔이면 당뇨를 예방할 수 있다.\n식사 후 체지방을 태워 주는 차.";
    const findings: ReviewFinding[] = [
      { quote: "당뇨를 예방할 수 있다", criterion_id: "FOOD-01", risk: "high", reason: "", suggestion: "가볍게 즐길 수 있다", explanation: "" },
      { quote: "체지방을  태워주는", criterion_id: "FOOD-03", risk: "high", reason: "", suggestion: "구수한", explanation: "" },
    ];
    const v = verifyFindings({ text: original, industry: "food", findings, candidates: [] });
    const r = reviseText(original, v.findings);
    assert.equal(r.revised_text, "하루 두 잔이면 가볍게 즐길 수 있다.\n식사 후 구수한 차.");
    assert.equal(r.applied, 2);
  });
});
