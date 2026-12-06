import { z } from "zod";

/**
 * 검수 기준표(data/criteria/*.json)와 출처 목록(data/sources.json)의 스키마.
 * data/criteria 내용은 사람 확인 없이 바꾸지 않는다 (CLAUDE.md 규칙 5).
 * 아직 원문으로 확인하지 않은 값은 TODO_MARK 문자열을 그대로 둔다.
 */

export const TODO_MARK = "TODO-확인";

export const SOURCE_TYPES = ["law", "notice", "guideline"] as const;
export const RISK_LEVELS = ["high", "medium", "review"] as const;
export const INDUSTRIES = ["common", "food", "cosmetics", "medical"] as const;

export const SourceTypeSchema = z.enum(SOURCE_TYPES);
export const RiskSchema = z.enum(RISK_LEVELS);
export const IndustrySchema = z.enum(INDUSTRIES);

/** 날짜(YYYY-MM-DD) 또는 아직 확인 전이면 TODO_MARK */
const CheckedDateSchema = z.union([z.literal(TODO_MARK), z.iso.date()]);

/**
 * 예시·예외 문장. source_id는 그 문장이 나온 출처(주로 가이드라인)를 가리킨다.
 * 작성자가 만든 설명용 예시는 source_id를 null로 둔다.
 */
export const ExampleSchema = z.object({
  text: z.string().min(1),
  source_id: z.string().min(1).nullable(),
});

export const CriterionItemSchema = z.object({
  id: z.string().regex(/^[A-Z]+-\d{2}$/, "id 형식은 PREFIX-00 (예: FOOD-01)"),
  category: z.string().min(1),
  rule: z.string().min(1),
  legal_basis: z.string().min(1),
  source_id: z.string().min(1),
  source_type: SourceTypeSchema,
  risk: RiskSchema,
  /** 1차 후보 탐지용 키워드(정규식 아님, 부분 문자열 일치) */
  patterns: z.array(z.string().min(1)).min(1),
  bad_examples: z.array(ExampleSchema),
  good_examples: z.array(ExampleSchema),
  /** 같은 표현이라도 문맥에 따라 허용되는 경우 */
  exceptions: z.array(ExampleSchema),
  checked_at: CheckedDateSchema,
});

export const CriteriaFileSchema = z.object({
  industry: IndustrySchema,
  label: z.string().min(1),
  version: z.string().min(1),
  items: z.array(CriterionItemSchema).min(1),
});

export const SourceSchema = z.object({
  source_id: z.string().min(1),
  name: z.string().min(1),
  type: SourceTypeSchema,
  /** 법령·고시는 api(국가법령정보 API로 개정 감시), 가이드라인은 manual */
  watch: z.enum(["api", "manual"]),
  law_id: z.string(),
  url: z.string(),
  last_checked: CheckedDateSchema,
  /** 국가법령정보 API로 마지막으로 확인한 최신 공포(발령) 정보. scripts/check-laws.ts --apply가 채운다. */
  api_latest: z
    .object({
      /** 법령일련번호 / 행정규칙일련번호 (개정될 때마다 바뀜) */
      serial: z.string(),
      /** 공포일 / 발령일 */
      announced_on: z.iso.date(),
      /** 공포번호 / 발령번호 */
      number: z.string(),
      /** 시행일 */
      effective_on: z.iso.date(),
      /** 제개정구분명 (일부개정, 전부개정 등) */
      revision: z.string(),
      /** API로 확인한 날 */
      checked_on: z.iso.date(),
    })
    .optional(),
});

export const SourcesFileSchema = z.array(SourceSchema);

/** 시행 예정 규제(data/upcoming.json). 현행 기준표에는 넣지 않고 따로 알린다. */
export const UpcomingItemSchema = z.object({
  id: z.string().min(1),
  industry: IndustrySchema,
  title: z.string().min(1),
  effective_date: z.iso.date(),
  legal_basis: z.string().min(1),
  source_id: z.string().min(1),
  summary: z.string().min(1),
  /** 시행되면 다시 봐야 할 기준 항목 id */
  affects: z.array(z.string()),
  checked_at: CheckedDateSchema,
});

export const UpcomingFileSchema = z.array(UpcomingItemSchema);

export type SourceType = z.infer<typeof SourceTypeSchema>;
export type Risk = z.infer<typeof RiskSchema>;
export type Industry = z.infer<typeof IndustrySchema>;
export type Example = z.infer<typeof ExampleSchema>;
export type CriterionItem = z.infer<typeof CriterionItemSchema>;
export type CriteriaFile = z.infer<typeof CriteriaFileSchema>;
export type Source = z.infer<typeof SourceSchema>;
export type UpcomingItem = z.infer<typeof UpcomingItemSchema>;
