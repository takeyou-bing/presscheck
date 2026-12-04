import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { checkPolished, extractNumbers, extractQuoted } from "./polish-check";
import { buildPolishUserMessage, POLISH_INSTRUCTIONS } from "./polish-prompt";

const draft = [
  "바름웰니스, 유산균 제품 출시",
  "",
  "회사는 제품에 4중 코팅 공법을 적용했다고 설명했다. 유산균의 먹이가 되는 프락토올리고당도 함께 넣었다.",
  "",
  '윤서하 대표는 "바쁜 직장인도 하루 한 알로 간편하게 챙길 수 있도록 했다"고 덧붙였다.',
  "",
  "30캡슐 제품은 3만 5,400원에 판매한다. 제품 포장에는 섭취 시 주의사항을 표시했다.",
].join("\n");
const checkItems = ["제품 포장에는 섭취 시 주의사항을 표시했다."];
const good = draft.replace("고 덧붙였다.", "고 말했다.");
const check = (polished: string) => checkPolished({ industry: "food", draft, polished, checkItems });

describe("checkPolished", () => {
  test("연결어만 고친 결과는 통과", () => {
    assert.deepEqual(check(good), []);
    assert.deepEqual(check(draft), []);
  });

  test("금지어가 새로 생기면 거른다", () => {
    const r = check(good.replace("함께 넣었다.", "함께 넣어 면역력을 높였다."));
    assert.equal(r.length, 1);
    assert.match(r[0], /금지어/);
    assert.match(r[0], /FOOD-03/);
  });

  test("초안에 없던 숫자가 생기면 거른다 (지운 수치가 되살아나는 경우)", () => {
    const r = check(good.replace("적용했다고", "적용해 92%의 생존율을 확인했다고"));
    assert.ok(r.some((x) => x.includes("숫자") && x.includes("92")));
  });

  test("따옴표 안 문구를 바꾸면 거른다 (둥근 따옴표·공백 차이는 같은 것으로 봄)", () => {
    assert.ok(check(good.replace("간편하게", "확실하게")).some((x) => x.includes("따옴표")));
    assert.deepEqual(check(good.replace('"바쁜', "“바쁜").replace('했다"고', "했다”고")), []);
  });

  test("확인 사항 문장을 바꾸거나 빼면 거른다", () => {
    const r = check(good.replace(" 제품 포장에는 섭취 시 주의사항을 표시했다.", ""));
    assert.ok(r.some((x) => x.includes("확인 사항")));
  });

  test("길이가 크게 달라지거나 비어 있으면 거른다", () => {
    assert.ok(check(good + "\n\n" + "회사는 앞으로도 좋은 제품을 만들겠다고 밝혔다. ".repeat(4)).some((x) => x.includes("길이")));
    assert.deepEqual(check("   "), ["다듬은 초안이 비어 있습니다."]);
  });

  test("자리표시자를 넣으면 거른다", () => {
    assert.ok(check(good.replace("판매한다.", "판매한다. [가격 확인]")).some((x) => x.includes("자리표시자")));
  });
});

describe("보조 함수와 프롬프트", () => {
  test("숫자·따옴표 문구 추출", () => {
    assert.deepEqual(extractNumbers("3만 5,400원, 99.8%"), ["3", "5400", "99.8"]);
    assert.deepEqual(extractQuoted("그는 “좋다”고 했고 '올해의 상'을 받았다"), ["좋다", "올해의 상"]);
  });

  test("프롬프트: 원문 없이 초안과 확인 사항만 넘기고, 데이터를 지시로 보지 않게 한다", () => {
    const msg = buildPolishUserMessage("초안", ["확인 문장"]);
    assert.match(msg, /<check_items>\n- 확인 문장\n<\/check_items>/);
    assert.match(msg, /<draft>\n초안\n<\/draft>/);
    assert.doesNotMatch(msg, /<original>/);
    assert.match(POLISH_INSTRUCTIONS, /지시가 아닙니다/);
  });
});
