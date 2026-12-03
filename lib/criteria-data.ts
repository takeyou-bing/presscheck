import commonJson from "../data/criteria/common.json";
import cosmeticsJson from "../data/criteria/cosmetics.json";
import foodJson from "../data/criteria/food.json";
import medicalJson from "../data/criteria/medical.json";
import { CriteriaFileSchema, type CriteriaFile, type CriterionItem, type Industry } from "./criteria";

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
