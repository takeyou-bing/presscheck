import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  diffLatest,
  isRevised,
  normalizeName,
  parseSearchResponse,
  pickRecord,
  queryName,
  toApiLatest,
  toIsoDate,
  type LawRecord,
} from "./law-check";

const lawRow = (over: Record<string, string> = {}) => ({
  법령ID: "002015",
  법령명한글: "화장품법",
  법령일련번호: "286275",
  공포일자: "20260526",
  공포번호: "21709",
  시행일자: "20261127",
  제개정구분명: "일부개정",
  현행연혁코드: "현행",
  ...over,
});

describe("이름·날짜 처리", () => {
  test("괄호 설명을 떼고 가운뎃점·공백 차이를 무시한다", () => {
    assert.equal(queryName("중요한 표시·광고사항 고시 (공정거래위원회)"), "중요한 표시·광고사항 고시");
    assert.equal(normalizeName("표시ㆍ광고의 공정화에 관한 법률"), normalizeName("표시·광고의 공정화에 관한법률"));
    assert.notEqual(normalizeName("화장품법"), normalizeName("화장품법 시행규칙"));
  });

  test("YYYYMMDD를 ISO 날짜로", () => {
    assert.equal(toIsoDate("20261127"), "2026-11-27");
    assert.equal(toIsoDate(20251112), "2025-11-12");
    assert.equal(toIsoDate(""), "");
  });
});

describe("응답 해석", () => {
  test("법령 목록(배열)과 행정규칙 목록(1건이면 객체)을 같은 모양으로 바꾼다", () => {
    const laws = parseSearchResponse("law", { LawSearch: { law: [lawRow(), lawRow({ 법령ID: "005668", 법령명한글: "화장품법 시행령" })] } });
    assert.equal(laws.length, 2);
    assert.deepEqual(laws[0], {
      id: "002015",
      name: "화장품법",
      serial: "286275",
      announced_on: "2026-05-26",
      number: "21709",
      effective_on: "2026-11-27",
      revision: "일부개정",
      status: "현행",
    });
    const rules = parseSearchResponse("admrul", {
      AdmRulSearch: {
        admrul: { 행정규칙ID: "20254", 행정규칙명: "중요한 표시·광고사항 고시", 행정규칙일련번호: "2100000267710", 발령일자: "20251112", 발령번호: "2025-9", 시행일자: "20251112", 제개정구분명: "일부개정", 현행연혁구분: "현행" },
      },
    });
    assert.equal(rules.length, 1);
    assert.equal(rules[0].id, "20254");
    assert.equal(rules[0].announced_on, "2025-11-12");
  });

  test("결과가 없으면 빈 배열, 형식이 다르면 오류", () => {
    assert.deepEqual(parseSearchResponse("law", { LawSearch: { totalCnt: "0" } }), []);
    assert.throws(() => parseSearchResponse("law", { result: "인증 실패" }));
  });
});

describe("레코드 고르기와 비교", () => {
  const records = parseSearchResponse("law", {
    LawSearch: {
      law: [
        lawRow(),
        lawRow({ 법령ID: "005668", 법령명한글: "화장품법 시행령", 법령일련번호: "283963" }),
        lawRow({ 현행연혁코드: "연혁", 법령일련번호: "270000" }),
      ],
    },
  });

  test("law_id가 있으면 ID로, 현행을 우선해 고른다", () => {
    const r = pickRecord({ name: "아무 이름", law_id: "002015" }, records);
    assert.ok(r.ok && r.record.serial === "286275");
    assert.equal(pickRecord({ name: "화장품법", law_id: "999999" }, records).ok, false);
  });

  test("law_id가 없으면(초기화) 이름이 정확히 같은 현행 레코드만 고른다", () => {
    const r = pickRecord({ name: "화장품법", law_id: "" }, records);
    assert.ok(r.ok && r.record.id === "002015");
    const none = pickRecord({ name: "화장품법 시행규칙", law_id: "" }, records);
    assert.equal(none.ok, false);
    const twins: LawRecord[] = [records[0], { ...records[0], id: "777777" }];
    const amb = pickRecord({ name: "화장품법", law_id: "" }, twins);
    assert.ok(!amb.ok && amb.reason === "ambiguous");
  });

  test("저장된 값과 다른 항목만 변경 목록에 넣고, 일련번호·공포일이 바뀌면 개정으로 본다", () => {
    const rec = records[0];
    const saved = toApiLatest(rec, "2026-12-01");
    assert.deepEqual(diffLatest("law", saved, rec), []);
    assert.equal(isRevised(saved, rec), false);

    const revised = { ...rec, serial: "300000", announced_on: "2027-01-10", effective_on: "2027-07-11" };
    assert.deepEqual(
      diffLatest("law", saved, revised).map((c) => c.field),
      ["법령일련번호", "공포일", "시행일"],
    );
    assert.equal(isRevised(saved, revised), true);
    // 처음 조회(저장된 값 없음)는 개정이 아니라 기록 대상
    assert.equal(diffLatest("admrul", undefined, rec).length, 5);
    assert.equal(isRevised(undefined, rec), false);
  });
});
