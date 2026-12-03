import commonJson from "../data/criteria/common.json";
import cosmeticsJson from "../data/criteria/cosmetics.json";
import foodJson from "../data/criteria/food.json";
import medicalJson from "../data/criteria/medical.json";
import sourcesJson from "../data/sources.json";
import upcomingJson from "../data/upcoming.json";
import {
  CriteriaFileSchema,
  SourcesFileSchema,
  UpcomingFileSchema,
  type CriteriaFile,
  type CriterionItem,
  type Industry,
  type Source,
  type UpcomingItem,
} from "./criteria";

/**
 * 기준표 JSON을 정적 import로 읽어 zod로 검증한 뒤 제공한다.
 * (정적 import라 Vercel 배포 번들에도 그대로 포함된다.)
 */

/** 사용자가 고를 수 있는 업종 (common은 항상 함께 적용) */
export type ReviewIndustry = Exclude<Industry, "common">;

const FILES: Record<Industry, CriteriaFile> = {
  common: CriteriaFileSchema.parse(commonJson),
  food: CriteriaFileSchema.parse(foodJson),
  cosmetics: CriteriaFileSchema.parse(cosmeticsJson),
  medical: CriteriaFileSchema.parse(medicalJson),
};

export function getCriteriaFile(industry: Industry): CriteriaFile {
  return FILES[industry];
}

/** 선택 업종 기준 + 공통 기준 (업종 기준을 앞에 둔다) */
export function getCriteriaFor(industry: ReviewIndustry): CriterionItem[] {
  return [...FILES[industry].items, ...FILES.common.items];
}

const SOURCES = new Map<string, Source>(SourcesFileSchema.parse(sourcesJson).map((s) => [s.source_id, s]));
const UPCOMING: UpcomingItem[] = UpcomingFileSchema.parse(upcomingJson);

export function getSource(sourceId: string): Source | undefined {
  return SOURCES.get(sourceId);
}

/**
 * 기준표 기준일: 선택 업종·공통 기준 항목 중 가장 최근에 원문과 대조한 날짜(checked_at).
 * TODO가 남은 항목은 날짜가 아니므로 건너뛴다.
 */
export function getCriteriaBaseDate(industry: ReviewIndustry): string | null {
  const dates = getCriteriaFor(industry)
    .map((i) => i.checked_at)
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort();
  return dates.at(-1) ?? null;
}

/** 선택 업종·공통의 시행 예정 규제 중 아직 시행되지 않은 것 (today: YYYY-MM-DD) */
export function getUpcomingFor(industry: ReviewIndustry, today: string): UpcomingItem[] {
  return UPCOMING.filter((u) => (u.industry === industry || u.industry === "common") && u.effective_date > today).sort(
    (a, b) => a.effective_date.localeCompare(b.effective_date),
  );
}
