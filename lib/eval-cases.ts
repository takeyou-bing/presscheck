import { z } from "zod";
import { IndustrySchema } from "./criteria";

/**
 * 시험용 가상 보도자료와 정답지(eval/cases/*.json) 스키마.
 * 회사·제품·기관·인물은 모두 가상이다.
 */

/** obvious: 위험 표현이 뚜렷함 / implicit: 금지어 없이 효능 암시 / clean: 문제없음(오탐 확인용) */
export const CASE_TYPES = ["obvious", "implicit", "clean"] as const;

export const ExpectedFindingSchema = z.object({
  /** 잡혀야 할 원문 구절 (text 안에 글자 그대로 있어야 함) */
  quote: z.string().min(1),
  /** 정답 기준 id. 여러 개면 그중 하나만 맞아도 정답으로 본다. */
  criterion_ids: z.array(z.string().min(1)).min(1),
});

export const EvalCaseSchema = z.object({
  id: z.string().regex(/^EVAL-[A-Z]+-\d{2}$/, "id 형식은 EVAL-업종-00 (예: EVAL-FOOD-01)"),
  industry: IndustrySchema.exclude(["common"]),
  type: z.enum(CASE_TYPES),
  title: z.string().min(1),
  text: z.string().min(1),
  expected: z.array(ExpectedFindingSchema),
  /** 문제 삼으면 안 되는 구절 (오탐 확인용, text 안에 글자 그대로 있어야 함) */
  clean_phrases: z.array(z.string().min(1)),
  /** 출제 의도와 정답 판단 근거 */
  note: z.string(),
});

/** 화면 '예시 불러오기'용 가상 보도자료(data/examples/*.json). 평가셋과 같은 형식이라 같은 검사를 받는다. */
export const ExampleCaseSchema = EvalCaseSchema.extend({
  id: z.string().regex(/^EXAMPLE-[A-Z]+-\d{2}$/, "id 형식은 EXAMPLE-업종-00 (예: EXAMPLE-FOOD-01)"),
});

export type EvalCase = z.infer<typeof EvalCaseSchema>;
export type ExpectedFinding = z.infer<typeof ExpectedFindingSchema>;
