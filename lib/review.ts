import "server-only";
import OpenAI, { APIError } from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import type { ReasoningEffort } from "openai/resources/shared";
import type { ReviewIndustry } from "./criteria-data";
import { getCriteriaFor } from "./criteria-data";
import { serverEnv } from "./env";
import {
  buildStaticPrefix,
  buildUserMessage,
  ReviewOutputSchema,
  type ReviewFinding,
} from "./review-prompt";
import { findCandidates, type RuleCandidate } from "./rules";

/**
 * AI 검수: OpenAI Responses API + Structured Outputs(zod).
 * - 모델·추론 강도는 환경 변수(OPENAI_MODEL_REVIEW, OPENAI_REASONING_EFFORT)로만 정한다.
 * - 보도자료 본문은 저장하거나 로그에 남기지 않는다. 이 모듈은 console을 쓰지 않는다.
 * - 결과의 criterion_id와 quote는 아직 검증 전이다. 사후 검증은 lib/verify.ts(STEP 06)에서 한다.
 */

export type ReviewUsage = {
  input_tokens: number;
  /** 프롬프트 캐시로 읽은 입력 토큰 */
  cached_input_tokens: number;
  output_tokens: number;
  /** 출력 토큰 중 추론 토큰 */
  reasoning_tokens: number;
  total_tokens: number;
};

export type ReviewErrorKind = "config" | "api" | "refusal" | "incomplete" | "parse";

type ReviewMeta = {
  model: string;
  effort: ReasoningEffort | null;
  duration_ms: number;
  usage: ReviewUsage | null;
  /** 이번 호출에 넘긴 금지어 후보 */
  candidates: RuleCandidate[];
};

export type ReviewResult =
  | ({ ok: true; findings: ReviewFinding[]; summary: string } & ReviewMeta)
  | ({ ok: false; error: { kind: ReviewErrorKind; message: string; status?: number } } & ReviewMeta);

const EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
/** 출력 상한. 추론 토큰도 여기에 포함되므로 넉넉히 둔다. */
const MAX_OUTPUT_TOKENS = 16000;

function readEffort(override?: string): ReasoningEffort | null {
  const v = (override ?? serverEnv.reasoningEffort())?.trim();
  return v && (EFFORTS as readonly string[]).includes(v) ? (v as ReasoningEffort) : null;
}

let client: OpenAI | null = null;
function getClient(): OpenAI {
  client ??= new OpenAI({ apiKey: serverEnv.openaiApiKey() });
  return client;
}

export type ReviewInput = {
  industry: ReviewIndustry;
  text: string;
  /** 금지어 검사 결과. 없으면 여기서 계산한다. */
  candidates?: RuleCandidate[];
  /** 평가 스크립트에서 추론 강도를 바꿔 비교할 때 사용 */
  effort?: string;
};

export async function reviewPressRelease(input: ReviewInput): Promise<ReviewResult> {
  const started = performance.now();
  const candidates = input.candidates ?? findCandidates(input.text, getCriteriaFor(input.industry));
  const meta = (usage: ReviewUsage | null, model: string, effort: ReasoningEffort | null): ReviewMeta => ({
    model,
    effort,
    usage,
    candidates,
    duration_ms: Math.round(performance.now() - started),
  });

  let model: string;
  let effort: ReasoningEffort | null;
  try {
    model = serverEnv.modelReview();
    effort = readEffort(input.effort);
    getClient();
  } catch (e) {
    return { ok: false, error: { kind: "config", message: (e as Error).message }, ...meta(null, "", null) };
  }

  let response;
  try {
    response = await getClient().responses.parse({
      model,
      ...(effort ? { reasoning: { effort } } : {}),
      max_output_tokens: MAX_OUTPUT_TOKENS,
      // 업종별로 같은 앞부분을 같은 캐시 키로 묶는다
      prompt_cache_key: `presscheck-review-${input.industry}`,
      // 입력 보도자료를 OpenAI 쪽에도 남기지 않는다
      store: false,
      input: [
        { role: "developer", content: buildStaticPrefix(input.industry) },
        { role: "user", content: buildUserMessage(input.text, candidates) },
      ],
      text: { format: zodTextFormat(ReviewOutputSchema, "press_review") },
    });
  } catch (e) {
    if (e instanceof APIError) {
      return {
        ok: false,
        error: { kind: "api", message: `OpenAI API 오류 (${e.status ?? "연결 실패"}): ${e.message}`, status: e.status },
        ...meta(null, model, effort),
      };
    }
    // 스키마에 맞지 않는 JSON 등
    return {
      ok: false,
      error: { kind: "parse", message: `응답을 해석하지 못했습니다: ${(e as Error).message}` },
      ...meta(null, model, effort),
    };
  }

  const u = response.usage;
  const usage: ReviewUsage | null = u
    ? {
        input_tokens: u.input_tokens,
        cached_input_tokens: u.input_tokens_details?.cached_tokens ?? 0,
        output_tokens: u.output_tokens,
        reasoning_tokens: u.output_tokens_details?.reasoning_tokens ?? 0,
        total_tokens: u.total_tokens,
      }
    : null;

  // 거절
  for (const item of response.output) {
    if (item.type !== "message") continue;
    for (const c of item.content) {
      if (c.type === "refusal") {
        return { ok: false, error: { kind: "refusal", message: `모델이 검수를 거절했습니다: ${c.refusal}` }, ...meta(usage, model, effort) };
      }
    }
  }

  // 응답 잘림 (출력 상한, 콘텐츠 필터 등)
  if (response.status === "incomplete") {
    const reason = response.incomplete_details?.reason ?? "unknown";
    const message =
      reason === "max_output_tokens"
        ? "응답이 출력 토큰 상한에 걸려 잘렸습니다. 보도자료를 나눠 검수하거나 추론 강도를 낮춰 주세요."
        : `응답이 완료되지 않았습니다 (${reason}).`;
    return { ok: false, error: { kind: "incomplete", message }, ...meta(usage, model, effort) };
  }

  if (response.status && response.status !== "completed") {
    return { ok: false, error: { kind: "api", message: `응답 상태가 ${response.status}입니다.` }, ...meta(usage, model, effort) };
  }

  const parsed = response.output_parsed;
  if (!parsed) {
    return { ok: false, error: { kind: "parse", message: "구조화된 검수 결과를 받지 못했습니다." }, ...meta(usage, model, effort) };
  }

  return { ok: true, findings: parsed.findings, summary: parsed.summary, ...meta(usage, model, effort) };
}
