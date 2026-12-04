import "server-only";
import OpenAI from "openai";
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

export type AiErrorKind = "config" | "api" | "refusal" | "incomplete" | "parse";

const EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

export function readEffort(override?: string): ReasoningEffort | null {
  const v = (override ?? serverEnv.reasoningEffort())?.trim();
  return v && (EFFORTS as readonly string[]).includes(v) ? (v as ReasoningEffort) : null;
}

let client: OpenAI | null = null;
export function getClient(): OpenAI {
  client ??= new OpenAI({ apiKey: serverEnv.openaiApiKey() });
  return client;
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
