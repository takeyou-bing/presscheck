import cosExample from "../eval/cases/cos-01.json";
import foodExample from "../eval/cases/food-01.json";
import medExample from "../eval/cases/med-01.json";
import upcomingJson from "../data/upcoming.json";
import { UpcomingFileSchema } from "./criteria";
import { getCriteriaBaseDate, getCriteriaFile, type ReviewIndustry } from "./criteria-data";
import { EvalCaseSchema } from "./eval-cases";

/**
 * 첫 화면에 넘길 데이터 (클라이언트 컴포넌트로 직렬화되는 값만).
 * 현재 시각을 쓰지 않는다: Cache Components에서 미리 렌더링되는 화면이라
 * 시행 예정 규제의 날짜 거르기는 검수 API 응답(오늘 기준)에 맡긴다.
 */

export const INDUSTRIES: ReviewIndustry[] = ["food", "cosmetics", "medical"];

/** 예시 보도자료: 평가셋의 가상 보도자료(위험 표현이 뚜렷한 것) 중 업종별 1건 */
const EXAMPLES: Record<ReviewIndustry, string> = {
  food: EvalCaseSchema.parse(foodExample).text,
  cosmetics: EvalCaseSchema.parse(cosExample).text,
  medical: EvalCaseSchema.parse(medExample).text,
};

export function getPageData() {
  const upcoming = UpcomingFileSchema.parse(upcomingJson);
  return {
    industries: INDUSTRIES.map((id) => ({
      id,
      label: getCriteriaFile(id).label,
      base_date: getCriteriaBaseDate(id),
      example: EXAMPLES[id],
    })),
    upcoming: upcoming.map((u) => ({
      id: u.id,
      industry: u.industry,
      title: u.title,
      effective_date: u.effective_date,
      summary: u.summary,
    })),
  };
}

export type PageData = ReturnType<typeof getPageData>;
