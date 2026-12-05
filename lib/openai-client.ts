import "server-only";
import OpenAI, { APIConnectionTimeoutError, APIError } from "openai";
import type { ReasoningEffort } from "openai/resources/shared";
import type { ResponseUsage } from "openai/resources/responses/responses";
import { serverEnv } from "./env";

/**
 * 검수(lib/review.ts)와 문장 다듬기(lib/polish.ts)가 함께 쓰는 OpenAI 클라이언트와 공통 처리.
 * API 키와 모델 ID는 환경 변수에서만 읽는다.
 */

export type AiUsage = {
  input_tokens: number;
  /** 프롬프트 캐시로 읽은 입력 토큰 */
  cached_input_tokens: number;
  output_tokens: number;
  /** 출력 토큰 중 추론 토큰 */
  reasoning_tokens: number;
  total_tokens: number;
};

export type AiErrorKind = "config" | "api" | "timeout" | "refusal" | "incomplete" | "parse";

const EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

export function readEffort(override?: string): ReasoningEffort | null {
  const v = (override ?? serverEnv.reasoningEffort())?.trim();
  return v && (EFFORTS as readonly string[]).includes(v) ? (v as ReasoningEffort) : null;
}

/**
 * AI 호출 하나의 최대 대기 시간. API 라우트의 maxDuration(150초) 안에서 정리된 오류를 돌려줄 수 있도록
 * 그보다 짧게 두고, SDK 기본 재시도(2회)는 끈다. 재시도가 붙으면 maxDuration을 넘겨 Vercel이 연결을 끊는다.
 * 위반이 많은 긴 글(3,400자, 지적 20건, 출력 약 6,200토큰)은 70초 정도 걸린다 (2026-12-06 측정).
 */
export const AI_TIMEOUT_MS = 130_000;

let client: OpenAI | null = null;
export function getClient(): OpenAI {
  client ??= new OpenAI({ apiKey: serverEnv.openaiApiKey(), timeout: AI_TIMEOUT_MS, maxRetries: 0 });
  return client;
}

/** SDK 호출 중 난 오류를 분류한다. APIError가 아니면 null (호출한 쪽에서 parse 등으로 처리) */
export function classifyApiError(e: unknown): { kind: AiErrorKind; message: string; status?: number } | null {
  if (e instanceof APIConnectionTimeoutError) {
    return { kind: "timeout", message: `OpenAI API 응답이 ${AI_TIMEOUT_MS / 1000}초 안에 오지 않았습니다.` };
  }
  if (e instanceof APIError) {
    return { kind: "api", message: `OpenAI API 오류 (${e.status ?? "연결 실패"}): ${e.message}`, status: e.status };
  }
  return null;
}

export function toUsage(u: ResponseUsage | undefined | null): AiUsage | null {
  return u
    ? {
        input_tokens: u.input_tokens,
        cached_input_tokens: u.input_tokens_details?.cached_tokens ?? 0,
        output_tokens: u.output_tokens,
        reasoning_tokens: u.output_tokens_details?.reasoning_tokens ?? 0,
        total_tokens: u.total_tokens,
      }
    : null;
}

/** 응답의 거절 메시지 (없으면 null) */
export function findRefusal(output: { type: string; content?: { type: string; refusal?: string }[] }[]): string | null {
  for (const item of output) {
    if (item.type !== "message" || !item.content) continue;
    for (const c of item.content) if (c.type === "refusal") return c.refusal ?? "";
  }
  return null;
}
