import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { ReviewFinding } from "./review-prompt";
import { findQuoteIssues, hasUnbalancedQuotes, reviseText } from "./revise";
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

  test("수정안이 비어 있으면(삭제) 공백이 겹쳐 남지 않는다", () => {
    const t = "첫 문장이다. 지울 문장이다. 끝 문장이다.\n둘째 줄. 줄 끝 문장이다.\n셋째 줄.";
    const del = (phrase: string) => {
      const s = t.indexOf(phrase);
      return { start: s, end: s + phrase.length, suggestion: "" };
    };
    // 문장 사이: 뒤따르는 공백을 함께 지움
    assert.equal(reviseText(t, [del("지울 문장이다.")]).revised_text, t.replace("지울 문장이다. ", ""));
    // 줄 끝: 앞쪽 공백을 함께 지움
    assert.equal(reviseText(t, [del("줄 끝 문장이다.")]).revised_text, t.replace(" 줄 끝 문장이다.", ""));
    // 줄 처음: 뒤 공백을 지워 줄이 공백으로 시작하지 않음
    assert.equal(reviseText(t, [del("둘째 줄.")]).revised_text, t.replace("둘째 줄. ", ""));
    // 연속 삭제도 겹침 없이 처리
    const r = reviseText(t, [del("지울 문장이다."), del("끝 문장이다.\n")]);
    assert.equal(r.applied, 2);
    assert.equal(r.revised_text, "첫 문장이다. 둘째 줄. 줄 끝 문장이다.\n셋째 줄.");
  });

  test("문단 전체를 지우면 빈 줄이 겹쳐 남지 않는다", () => {
    const t = "가 문단.\n\n나 문단.\n\n다 문단.\n\n라 문단.";
    const del = (p: string) => ({ start: t.indexOf(p), end: t.indexOf(p) + p.length, suggestion: "" });
    assert.equal(reviseText(t, [del("나 문단.")]).revised_text, "가 문단.\n\n다 문단.\n\n라 문단.");
    assert.equal(reviseText(t, [del("나 문단."), del("다 문단.")]).revised_text, "가 문단.\n\n라 문단.");
    assert.equal(reviseText(t, [del("라 문단.")]).revised_text, "가 문단.\n\n나 문단.\n\n다 문단.");
    assert.equal(reviseText(t, [del("가 문단.")]).revised_text, "나 문단.\n\n다 문단.\n\n라 문단.");
  });

  test("이어진 문장을 연달아 지워도 공백·빈 줄이 남지 않는다", () => {
    const t = "가 문장. 나 문장. 다 문장.\n\n라 문장. 마 문장.\n\n바 문장. 사 문장.\n\n아 문장.";
    const del = (p: string) => ({ start: t.indexOf(p), end: t.indexOf(p) + p.length, suggestion: "" });
    // 문단 끝의 두 문장
    assert.equal(
      reviseText(t, [del("나 문장."), del("다 문장.")]).revised_text,
      "가 문장.\n\n라 문장. 마 문장.\n\n바 문장. 사 문장.\n\n아 문장.",
    );
    // 문단을 이루는 두 문장을 모두 지우면 문단째 빠진다
    assert.equal(
      reviseText(t, [del("바 문장."), del("사 문장.")]).revised_text,
      "가 문장. 나 문장. 다 문장.\n\n라 문장. 마 문장.\n\n아 문장.",
    );
  });

  test("수정안 끝의 공백이 원문 공백과 겹치면 하나만 남긴다", () => {
    const t = '회사 측은 "효과가 있다"며 "살이 빠진다"고 설명했다.';
    const a = '회사 측은 "효과가 있다"며';
    const b = '"살이 빠진다"고 설명했다.';
    const r = reviseText(t, [
      { start: 0, end: a.length, suggestion: "회사 측은 " },
      { start: t.indexOf(b), end: t.length, suggestion: "제품을 소개했다." },
    ]);
    assert.equal(r.revised_text, "회사 측은 제품을 소개했다.");
  });

  test("공백만 있는 수정안도 삭제로 보고, 일반 수정안의 앞뒤 공백은 그대로 둔다", () => {
    assert.equal(reviseText("가 나 다", [{ start: 2, end: 3, suggestion: "  " }]).revised_text, "가 다");
    assert.equal(reviseText("가나다", [{ start: 1, end: 2, suggestion: " X " }]).revised_text, "가 X 다");
  });

  test("바꿀 것이 없으면 원문 그대로", () => {
    assert.deepEqual(reviseText(text, []), { revised_text: text, applied: 0, skipped: 0, held: [] });
  });

  test("원문과 같은 수정안(확인만 필요)과 자리표시자가 든 수정안은 반영하지 않고 held로 돌려준다", () => {
    const t = "의원이 시술을 도입했다. 효과가 좋다. 회복이 빠르다. 예약은 [대표번호]로.";
    const at = (p: string) => t.indexOf(p);
    const r = reviseText(t, [
      { id: "F1", start: at("의원이 시술을 도입했다."), end: at("의원이 시술을 도입했다.") + 13, suggestion: "의원이 시술을 도입했다. [부작용을 이곳에 기재]" },
      { id: "F2", start: at("효과가 좋다."), end: at("효과가 좋다.") + 7, suggestion: "효과가 좋다." },
      { id: "F3", start: at("회복이 빠르다."), end: at("회복이 빠르다.") + 8, suggestion: "회복 기간은 사람마다 다르다." },
      { id: "F4", start: at("○○ 없음") , end: -1, suggestion: "x" },
      // 원문에 이미 있던 대괄호는 자리표시자로 보지 않는다
      { id: "F5", start: at("예약은 [대표번호]로."), end: t.length, suggestion: "예약은 [대표번호]로 받는다." },
    ]);
    assert.equal(r.revised_text, "의원이 시술을 도입했다. 효과가 좋다. 회복 기간은 사람마다 다르다. 예약은 [대표번호]로 받는다.");
    assert.equal(r.applied, 2);
    assert.equal(r.skipped, 1);
    assert.deepEqual(r.held, [
      { id: "F1", reason: "placeholder" },
      { id: "F2", reason: "unchanged" },
    ]);
  });

  test("verifyFindings 결과로 수정본을 만든다 (AI 재호출 없음)", () => {
    const original = "하루 두 잔이면 당뇨를 예방할 수 있다.\n식사 후 체지방을 태워 주는 차.";
    const findings: ReviewFinding[] = [
      { quote: "당뇨를 예방할 수 있다", criterion_id: "FOOD-01", related_criterion_ids: [], risk: "high", reason: "", suggestion: "가볍게 즐길 수 있다", if_substantiated: null, explanation: "" },
      { quote: "체지방을  태워주는", criterion_id: "FOOD-03", related_criterion_ids: [], risk: "high", reason: "", suggestion: "구수한", if_substantiated: null, explanation: "" },
    ];
    const v = verifyFindings({ text: original, industry: "food", findings, candidates: [] });
    const r = reviseText(original, v.findings);
    assert.equal(r.revised_text, "하루 두 잔이면 가볍게 즐길 수 있다.\n식사 후 구수한 차.");
    assert.equal(r.applied, 2);
  });
});

describe("따옴표 짝 확인", () => {
  test("곧은 따옴표 홀수, 둥근 따옴표 여닫이 불일치를 찾는다", () => {
    assert.equal(hasUnbalancedQuotes('그는 "좋다"고 말했다.'), false);
    assert.equal(hasUnbalancedQuotes('이어 "뼈이식 필요 여부는 검사로 정한다.'), true);
    assert.equal(hasUnbalancedQuotes("“좋다”고 했고 ‘상’을 받았다"), false);
    assert.equal(hasUnbalancedQuotes("“좋다고 했다"), true);
  });

  test("수정으로 새로 깨진 줄만 돌려주고, 원문부터 깨져 있던 줄은 뺀다", () => {
    const original = ['원장은 "통증 없이 끝난다"며 "성공률이 높다"고 말했다.', '인용 "원문부터 짝이 안 맞음'].join("\n");
    const revised = ['원장은 "검사 결과에 따라 다르다고 말했다.', '인용 "원문부터 짝이 안 맞음'].join("\n");
    assert.deepEqual(findQuoteIssues(original, revised), ['원장은 "검사 결과에 따라 다르다고 말했다.']);
    assert.deepEqual(findQuoteIssues(original, original), []);
  });
});
