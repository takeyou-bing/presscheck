import { z } from "zod";
import { polishDraft } from "@/lib/polish";

/**
 * 문장 다듬기 API: POST /api/polish  { industry, draft, check_items }
 * 수정 초안의 연결·흐름만 AI로 다듬고 코드로 검증한다 (lib/polish.ts, lib/polish-check.ts).
 *
 * - 보도자료 본문은 저장하지 않고, 응답 외에는 어디에도 출력하지 않는다. 오류 로그에는 업종과 글자 수만 남긴다.
 * - runtime은 지정하지 않는다 (app/api/review/route.ts 주석 참고).
 */
export const maxDuration = 150;

const MAX_TEXT_LENGTH = 6000;

const RequestSchema = z.object({
  industry: z.enum(["food", "cosmetics", "medical"], {
    error: "업종(industry)은 food, cosmetics, medical 중 하나여야 합니다.",
  }),
  draft: z
    .string({ error: "수정 초안(draft)을 문자열로 보내 주세요." })
    .trim()
    .min(1, { error: "다듬을 수정 초안이 없습니다." })
    .max(MAX_TEXT_LENGTH, { error: `수정 초안은 최대 ${MAX_TEXT_LENGTH.toLocaleString()}자까지 다듬을 수 있습니다.` }),
  check_items: z.array(z.string().max(1000)).max(50).default([]),
});

const NO_STORE = { "Cache-Control": "no-store" };

function errorResponse(status: number, message: string) {
  return Response.json({ error: { message } }, { status, headers: NO_STORE });
}

function logError(kind: string, industry: string | undefined, length: number | undefined, status?: number) {
  console.error(JSON.stringify({ route: "/api/polish", kind, industry: industry ?? null, length: length ?? null, status }));
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorResponse(400, "요청 형식이 올바르지 않습니다. JSON으로 보내 주세요.");
  }

  const parsed = RequestSchema.safeParse(body);
  if (!parsed.success) return errorResponse(400, parsed.error.issues[0]?.message ?? "입력값을 확인해 주세요.");
  const { industry, draft, check_items } = parsed.data;

  let result;
  try {
    result = await polishDraft({ industry, draft, checkItems: check_items });
  } catch {
    logError("unexpected", industry, draft.length);
    return errorResponse(500, "문장을 다듬는 중 예상하지 못한 오류가 났습니다. 잠시 후 다시 시도해 주세요.");
  }

  if (!result.ok) {
    const { kind, status } = result.error;
    logError(kind, industry, draft.length, status);
    switch (kind) {
      case "config":
        return errorResponse(500, "서버 설정에 문제가 있어 문장을 다듬을 수 없습니다. 관리자에게 알려 주세요.");
      case "api":
        return status === 429
          ? errorResponse(429, "요청이 많아 잠시 다듬을 수 없습니다. 잠시 후 다시 시도해 주세요.")
          : errorResponse(502, "AI 서비스에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.");
      case "timeout":
        return errorResponse(504, "AI 응답이 늦어 다듬기를 중단했습니다. 기존 수정 초안을 사용하거나 잠시 후 다시 시도해 주세요.");
      case "refusal":
      case "incomplete":
        return errorResponse(422, "AI가 문장을 다듬지 못했습니다. 기존 수정 초안을 사용해 주세요.");
      case "parse":
        return errorResponse(502, "AI 결과를 해석하지 못했습니다. 다시 시도해 주세요.");
    }
  }

  const meta = { model: result.model, effort: result.effort, usage: result.usage, ai_ms: result.ai_ms };
  return Response.json(
    result.verified
      ? { verified: true, polished_text: result.polished_text, notes: result.notes, meta }
      : { verified: false, reasons: result.reasons, meta },
    { headers: NO_STORE },
  );
}
