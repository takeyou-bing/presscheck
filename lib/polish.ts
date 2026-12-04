import "server-only";
import { APIError } from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import type { ReasoningEffort } from "openai/resources/shared";
import type { ReviewIndustry } from "./criteria-data";
import { serverEnv } from "./env";
import { findRefusal, getClient, readEffort, toUsage, type AiErrorKind, type AiUsage } from "./openai-client";
import { checkPolished } from "./polish-check";
import { buildPolishUserMessage, POLISH_INSTRUCTIONS, PolishOutputSchema } from "./polish-prompt";

/**
 * 문장 다듬기: 수정 초안의 연결·흐름만 AI로 다듬고, 결과는 코드로 검증한다.
 * - 모델은 OPENAI_MODEL_SUMMARY, 추론 강도는 OPENAI_REASONING_EFFORT (환경 변수로만 지정).
 * - 보도자료 본문은 저장하거나 로그에 남기지 않는다. 이 모듈은 console을 쓰지 않는다.
 * - 검증을 통과하지 못하면 다듬은 글을 돌려주지 않는다.
 */

const MAX_OUTPUT_TOKENS = 16000;

type PolishMeta = { model: string; effort: ReasoningEffort | null; usage: AiUsage | null; ai_ms: number };

export type PolishResult =
  | ({ ok: true; verified: true; polished_text: string; notes: string[] } & PolishMeta)
  | ({ ok: true; verified: false; reasons: string[] } & PolishMeta)
  | ({ ok: false; error: { kind: AiErrorKind; message: string; status?: number } } & PolishMeta);

export async function polishDraft(input: {
  industry: ReviewIndustry;
  draft: string;
  checkItems: string[];
}): Promise<PolishResult> {
  const started = performance.now();
  const meta = (usage: AiUsage | null, model: string, effort: ReasoningEffort | null): PolishMeta => ({
    model,
    effort,
    usage,
    ai_ms: Math.round(performance.now() - started),
  });

  let model: string;
  let effort: ReasoningEffort | null;
  try {
    model = serverEnv.modelSummary();
    effort = readEffort();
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
      prompt_cache_key: "presscheck-polish",
      store: false,
      input: [
        { role: "developer", content: POLISH_INSTRUCTIONS },
        { role: "user", content: buildPolishUserMessage(input.draft, input.checkItems) },
      ],
      text: { format: zodTextFormat(PolishOutputSchema, "press_polish") },
    });
  } catch (e) {
    if (e instanceof APIError) {
      return {
        ok: false,
        error: { kind: "api", message: `OpenAI API 오류 (${e.status ?? "연결 실패"}): ${e.message}`, status: e.status },
        ...meta(null, model, effort),
      };
    }
    return { ok: false, error: { kind: "parse", message: (e as Error).message }, ...meta(null, model, effort) };
  }

  const usage = toUsage(response.usage);
  const refusal = findRefusal(response.output);
  if (refusal !== null) {
    return { ok: false, error: { kind: "refusal", message: refusal }, ...meta(usage, model, effort) };
  }
  if (response.status === "incomplete") {
    return {
      ok: false,
      error: { kind: "incomplete", message: `응답이 완료되지 않았습니다 (${response.incomplete_details?.reason ?? "unknown"}).` },
      ...meta(usage, model, effort),
    };
  }
  const parsed = response.output_parsed;
  if (!parsed) {
    return { ok: false, error: { kind: "parse", message: "구조화된 결과를 받지 못했습니다." }, ...meta(usage, model, effort) };
  }

  const polished = parsed.polished_text.replace(/\r\n/g, "\n").trim();
  const reasons = checkPolished({ industry: input.industry, draft: input.draft, polished, checkItems: input.checkItems });
  if (reasons.length) return { ok: true, verified: false, reasons, ...meta(usage, model, effort) };
  return {
    ok: true,
    verified: true,
    polished_text: polished,
    notes: parsed.notes.slice(0, 5),
    ...meta(usage, model, effort),
  };
}
