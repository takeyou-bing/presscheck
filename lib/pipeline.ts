import "server-only";
import { getCriteriaFor, type ReviewIndustry } from "./criteria-data";
import { reviewPressRelease, type ReviewResult } from "./review";
import { reviseText, type ReviseResult } from "./revise";
import { findCandidates, type RuleCandidate } from "./rules";
import { verifyFindings, type VerifyResult } from "./verify";

/**
 * 프레스체크 전체 과정: 금지어 검사 → AI 검수 → 사후 검증 → 수정본.
 * 검수 API(STEP 08)와 평가 스크립트(STEP 07)가 같은 과정을 쓰도록 한곳에 둔다.
 * 보도자료 본문은 저장하거나 로그에 남기지 않는다.
 */

type ReviewMeta = Pick<ReviewResult, "model" | "effort" | "usage" | "duration_ms">;

export type PressCheckResult =
  | {
      ok: true;
      summary: string;
      verify: VerifyResult;
      revise: ReviseResult;
      candidates: RuleCandidate[];
      review: ReviewMeta;
      /** AI가 돌려준 지적 수 (사후 검증 전) */
      raw_findings_count: number;
      total_ms: number;
    }
  | {
      ok: false;
      error: Extract<ReviewResult, { ok: false }>["error"];
      candidates: RuleCandidate[];
      review: ReviewMeta;
      total_ms: number;
    };

export async function runPressCheck(input: {
  industry: ReviewIndustry;
  text: string;
  effort?: string;
}): Promise<PressCheckResult> {
  const started = performance.now();
  const candidates = findCandidates(input.text, getCriteriaFor(input.industry));
  const r = await reviewPressRelease({ ...input, candidates });
  const review: ReviewMeta = { model: r.model, effort: r.effort, usage: r.usage, duration_ms: r.duration_ms };
  if (!r.ok) {
    return { ok: false, error: r.error, candidates, review, total_ms: Math.round(performance.now() - started) };
  }
  const verify = verifyFindings({
    text: input.text,
    industry: input.industry,
    findings: r.findings,
    checks: r.checks,
    candidates,
  });
  const revise = reviseText(input.text, verify.findings);
  return {
    ok: true,
    summary: r.summary,
    verify,
    revise,
    candidates,
    review,
    raw_findings_count: r.findings.length,
    total_ms: Math.round(performance.now() - started),
  };
}
