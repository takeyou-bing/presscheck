/**
 * 금지어 검사 테스트: npm test
 * 단위 테스트(이스케이프·띄어쓰기·조사)와 eval/cases 시험 자료 테스트.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import type { CriterionItem } from "./criteria";
import { getCriteriaFor } from "./criteria-data";
import { EvalCaseSchema, type EvalCase } from "./eval-cases";
import { escapeRegExp, findCandidates, patternToRegExp, type RuleCandidate } from "./rules";

function item(id: string, patterns: string[]): CriterionItem {
  return {
    id,
    category: "test",
    rule: "test",
    legal_basis: "test",
    source_id: "test",
    source_type: "law",
    risk: "high",
    patterns,
    bad_examples: [],
    good_examples: [],
    exceptions: [],
    checked_at: "2026-12-03",
  };
}

describe("patternToRegExp", () => {
  test("정규식 특수문자를 글자 그대로 찾는다", () => {
    assert.equal(escapeRegExp("No.1 (100%)"), "No\\.1 \\(100%\\)");
    assert.ok(patternToRegExp("No.1").test("업계 No.1 브랜드"));
    assert.ok(!patternToRegExp("No.1").test("No11"));
    assert.ok(patternToRegExp("효과 %").test("효과 %"));
  });

  test("영문 대소문자를 구분하지 않는다", () => {
    assert.ok(patternToRegExp("No.1").test("no.1"));
    assert.ok(patternToRegExp("SPF").test("spf50"));
  });

  test("띄어쓰기가 달라도 일치한다", () => {
    for (const t of ["의사 추천", "의사추천", "의사  추천", "의사\n추천"]) {
      assert.ok(patternToRegExp("의사 추천").test(t), t);
    }
    assert.ok(patternToRegExp("업계 최").test("업계최고"));
  });
});

describe("findCandidates", () => {
  test("조사가 붙어도 찾고, 어절 전체를 word로 돌려준다", () => {
    const [c] = findCandidates("이 차는 당뇨를 치료합니다.", [item("T-01", ["당뇨"])]);
    assert.equal(c.match, "당뇨");
    assert.equal(c.word, "당뇨를");
    assert.equal(c.status, "candidate");
    assert.equal(c.source, "rule");
  });

  test("같은 기준 안에서 겹치는 일치는 가장 긴 것만 남긴다", () => {
    const cands = findCandidates("업계 최고의 품질", [item("T-01", ["최고", "업계 최"])]);
    assert.equal(cands.length, 1);
    assert.equal(cands[0].match, "업계 최");
  });

  test("다른 기준이 같은 구절에 걸리면 각각 남긴다", () => {
    const cands = findCandidates("최고의 보습력", [item("A-01", ["최고"]), item("B-01", ["최고"])]);
    assert.deepEqual(
      cands.map((c) => c.criterion_id),
      ["A-01", "B-01"],
    );
  });

  test("일치가 없으면 빈 배열", () => {
    assert.deepEqual(findCandidates("구수한 맛이 특징이다.", [item("T-01", ["치료"])]), []);
  });
});

// ---------- eval/cases ----------
const EVAL_DIR = path.join(__dirname, "..", "eval", "cases");
const cases: EvalCase[] = readdirSync(EVAL_DIR)
  .filter((f) => f.endsWith(".json"))
  .sort()
  .map((f) => EvalCaseSchema.parse(JSON.parse(readFileSync(path.join(EVAL_DIR, f), "utf8"))));

/** 정답 구절과 위치가 겹치고 기준 id도 맞는 후보가 있는가 */
function caught(c: EvalCase, quote: string, ids: string[], cands: RuleCandidate[]): boolean {
  const s = c.text.indexOf(quote);
  const e = s + quote.length;
  return cands.some((k) => k.start < e && s < k.end && ids.includes(k.criterion_id));
}

describe("eval/cases 시험 자료", () => {
  test("시험 자료가 있다", () => assert.ok(cases.length >= 10));

  for (const c of cases) {
    const items = getCriteriaFor(c.industry);
    const allowed = new Set(items.map((i) => i.id));
    const cands = findCandidates(c.text, items);
    const hits = c.expected.filter((ex) => caught(c, ex.quote, ex.criterion_ids, cands)).length;

    test(`${c.id} (${c.type}): 후보 ${cands.length}개, 정답 구절 ${hits}/${c.expected.length} 탐지`, () => {
      for (const k of cands) {
        assert.equal(k.match, c.text.slice(k.start, k.end), "위치와 구절이 맞아야 한다");
        assert.ok(allowed.has(k.criterion_id), `${k.criterion_id}는 ${c.industry}·common 기준이어야 한다`);
        assert.equal(k.status, "candidate");
      }
      if (c.type === "obvious") {
        // 위험이 뚜렷한 자료는 금지어 검사만으로도 하나 이상 잡혀야 한다
        assert.ok(hits >= 1, "정답 구절을 하나도 못 찾음");
      }
      if (c.type === "implicit") {
        // 금지어 없이 암시하는 자료는 금지어 검사로 못 잡는다 → AI 문맥 판단이 필요한 이유
        assert.equal(hits, 0, "implicit 자료가 금지어로 잡힘 — 자료나 patterns를 다시 볼 것");
      }
    });
  }
});
