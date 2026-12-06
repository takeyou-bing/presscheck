import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  diffArticles,
  formatChangesForPrompt,
  lawLink,
  parseAdmrulBody,
  parseLawBody,
  replaceCriterionField,
  verifyDraft,
  type CriterionRef,
} from "./law-text";

const lawBody = (third: string) => ({
  법령: {
    기본정보: {},
    조문: {
      조문단위: [
        { 조문번호: "1", 조문여부: "조문", 조문내용: "제1조(목적) 이 법은 목적을 정한다." },
        { 조문번호: "2", 조문여부: "전문", 조문내용: "      제2장 표시·광고" },
        {
          조문번호: "2",
          조문가지번호: "3",
          조문여부: "조문",
          조문내용: "제2조의3(정의)",
          항: { 호: [{ 호내용: "1. \"광고\"란 알리는 것이다.", 목: [{ 목내용: "가. 신문" }] }] },
        },
        {
          조문번호: "3",
          조문여부: "조문",
          조문내용: "제3조(금지)",
          항: [{ 항내용: `① ${third} <개정 2025.1.31>` }, { 항내용: "② 그 밖의 사항." }],
        },
      ],
    },
  },
});

describe("본문 해석", () => {
  test("법령 본문: 장 제목은 빼고, 가지 조문 키와 항·호·목 내용을 모은다", () => {
    const xs = parseLawBody(lawBody("거짓 광고를 하지 않는다."));
    assert.deepEqual(xs.map((x) => x.key), ["제1조", "제2조의3", "제3조"]);
    assert.equal(xs[1].text, "제2조의3(정의)\n1. \"광고\"란 알리는 것이다.\n가. 신문");
    assert.ok(xs[2].text.includes("② 그 밖의 사항."));
    assert.throws(() => parseLawBody({ result: "인증 실패" }));
  });

  test("행정규칙 본문: 조문 문자열 배열과 별표(중첩 배열)를 조문 목록으로", () => {
    const xs = parseAdmrulBody({
      AdmRulService: {
        조문내용: ["제1조(목적) 이 고시는 목적을 정한다.", "제2조의2(예시) 예시는 다음과 같다."],
        별표: { 별표단위: { 별표번호: "0001", 별표제목: "유사 명칭", 별표내용: [["[별표 1] 유사 명칭", " 가. 경옥고"]] } },
      },
    });
    assert.deepEqual(xs.map((x) => x.key), ["제1조", "제2조의2", "별표1"]);
    assert.equal(xs[2].title, "[별표 1] 유사 명칭");
    assert.equal(xs[2].text, "[별표 1] 유사 명칭\n가. 경옥고");
  });
});

describe("개정 전후 비교", () => {
  test("바뀐 조문·신설·삭제만 고르고, 공백과 개정 이력 꼬리표 차이는 무시한다", () => {
    const before = parseLawBody(lawBody("거짓 광고를 하지 않는다."));
    const same = parseLawBody(lawBody("거짓  광고를 하지 않는다."));
    assert.deepEqual(diffArticles(before, same), []);

    const after = parseLawBody(lawBody("거짓·과장 광고를 하지 않는다.")).filter((a) => a.key !== "제1조");
    after.push({ key: "제4조", title: "제4조(신설)", text: "제4조(신설) 새 조문." });
    const d = diffArticles(before, after);
    assert.deepEqual(d.map((c) => `${c.kind}:${c.key}`), ["changed:제3조", "added:제4조", "removed:제1조"]);
  });

  test("프롬프트용 텍스트는 길이를 제한하고 잘렸음을 알린다", () => {
    const changes = Array.from({ length: 5 }, (_, i) => ({ kind: "added" as const, key: `제${i}조`, title: `제${i}조`, after: "가".repeat(400) }));
    const r = formatChangesForPrompt(changes, 300, 1000);
    assert.equal(r.truncated, true);
    assert.ok(r.text.includes("…(이하 생략)"));
    assert.ok(r.text.includes("길이 제한으로 생략"));
  });
});

describe("AI 초안 검증과 반영", () => {
  const refs: CriterionRef[] = [
    { id: "FOOD-01", rule: "질병 예방·치료를 표방하지 않는다.", legal_basis: "법 제8조제1항제1호", file: "food.json" },
    { id: "FOOD-02", rule: "의약품처럼 인식하게 하지 않는다.", legal_basis: "법 제8조제1항제2호", file: "food.json" },
  ];

  test("이 출처를 쓰지 않는 id·빈 문장·같은 값·중복을 빼고, 수정안 항목은 영향 항목에 넣는다", () => {
    const { draft, dropped } = verifyDraft(
      {
        summary: "제8조가 바뀌었다.",
        affected: [{ criterion_id: "COS-01", reason: "x" }],
        edits: [
          { criterion_id: "FOOD-02", field: "legal_basis", new_text: " 법 제8조제1항제3호 ", reason: "호 이동" },
          { criterion_id: "FOOD-02", field: "legal_basis", new_text: "법 제8조제1항제4호", reason: "중복" },
          { criterion_id: "FOOD-01", field: "rule", new_text: "질병 예방·치료를 표방하지 않는다.", reason: "같음" },
          { criterion_id: "FOOD-01", field: "rule", new_text: "  ", reason: "빈 문장" },
          { criterion_id: "MED-01", field: "rule", new_text: "새 규칙", reason: "다른 출처" },
        ],
        needs_human: [],
      },
      refs,
    );
    assert.deepEqual(draft.edits.map((e) => `${e.criterion_id}:${e.new_text}`), ["FOOD-02:법 제8조제1항제3호"]);
    assert.deepEqual(draft.affected.map((a) => a.criterion_id), ["FOOD-02"]);
    assert.equal(dropped.length, 5);
  });

  test("기준표 파일 서식을 지킨 채 그 항목의 값만 바꾼다", () => {
    const file = [
      "{",
      '  "items": [',
      "    {",
      '      "id": "FOOD-01",',
      '      "legal_basis": "법 제8조제1항제2호",',
      '      "bad_examples": [{ "text": "a", "source_id": null }]',
      "    },",
      "    {",
      '      "id": "FOOD-02",',
      '      "legal_basis": "법 제8조제1항제2호",',
      '      "bad_examples": [{ "text": "b", "source_id": null }]',
      "    }",
      "  ]",
      "}",
    ].join("\n");
    const next = replaceCriterionField(file, "FOOD-02", "legal_basis", "법 제8조제1항제2호", "법 제8조제1항제3호 \"새\"");
    assert.ok(next);
    const parsed = JSON.parse(next);
    assert.equal(parsed.items[0].legal_basis, "법 제8조제1항제2호");
    assert.equal(parsed.items[1].legal_basis, "법 제8조제1항제3호 \"새\"");
    assert.ok(next.includes('[{ "text": "b", "source_id": null }]'));
    assert.equal(replaceCriterionField(file, "FOOD-02", "rule", "없는 값", "x"), null);
    assert.equal(replaceCriterionField(file, "FOOD-09", "legal_basis", "법 제8조제1항제2호", "x"), null);
  });

  test("원문 링크는 일련번호 기준", () => {
    assert.equal(lawLink("law", "286275"), "https://www.law.go.kr/LSW/lsInfoP.do?lsiSeq=286275");
    assert.equal(lawLink("admrul", "2100000289232"), "https://www.law.go.kr/LSW/admRulInfoP.do?admRulSeq=2100000289232");
  });
});
