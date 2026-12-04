import {
  getCriteriaBaseDate,
  getCriteriaFile,
  getCriteriaFor,
  getSource,
  getUpcomingFor,
  type ReviewIndustry,
} from "./criteria-data";
import type { PressCheckResult } from "./pipeline";

/**
 * 검수 API 응답 본문. route(app/api/review)에서 만들고, 화면은 이 타입을 import type으로만 쓴다.
 */
export function buildReviewResponse(
  industry: ReviewIndustry,
  result: Extract<PressCheckResult, { ok: true }>,
  today: string,
  totalMs: number,
) {
  const industryFile = getCriteriaFile(industry);
  const commonFile = getCriteriaFile("common");
  const items = getCriteriaFor(industry).map((item) => {
    const source = getSource(item.source_id);
    return {
      id: item.id,
      industry: industryFile.items.includes(item) ? industry : ("common" as const),
      category: item.category,
      rule: item.rule,
      legal_basis: item.legal_basis,
      risk: item.risk,
      source_type: item.source_type,
      source_id: item.source_id,
      source_name: source?.name ?? null,
      source_url: source?.url || null,
      checked_at: item.checked_at,
    };
  });

  return {
    industry,
    summary: result.summary,
    findings: result.verify.findings,
    checks: result.verify.checks,
    revised_text: result.revise.revised_text,
    criteria: {
      base_date: getCriteriaBaseDate(industry),
      versions: { [industry]: industryFile.version, common: commonFile.version } as Record<string, string>,
      items,
    },
    upcoming: getUpcomingFor(industry, today),
    evidence: {
      candidates: result.candidates,
      dismissed_candidates: result.verify.dismissed_candidates,
      raw_findings_count: result.raw_findings_count,
      removed_count: result.verify.removed.count,
      removed: result.verify.removed.items.map((r) => ({ criterion_id: r.criterion_id, reason: r.reason })),
      merged_count: result.verify.merged_count,
      revise: { applied: result.revise.applied, skipped: result.revise.skipped, held: result.revise.held },
    },
    meta: {
      model: result.review.model,
      effort: result.review.effort,
      usage: result.review.usage,
      ai_ms: result.review.duration_ms,
      total_ms: totalMs,
    },
  };
}

export type ReviewApiResponse = ReturnType<typeof buildReviewResponse>;
export type ReviewApiError = { error: { message: string; details?: string[] } };
export type CriteriaItemInfo = ReviewApiResponse["criteria"]["items"][number];
