import { z } from "zod";
import {
  getCriteriaBaseDate,
  getCriteriaFile,
  getCriteriaFor,
  getSource,
  getUpcomingFor,
} from "@/lib/criteria-data";
import { runPressCheck } from "@/lib/pipeline";

/**
 * 검수 API: POST /api/review  { industry, text }
 * 처리 순서: 금지어 검사 → AI 검수 → 사후 검증 → 수정본 (lib/pipeline.ts)
 *
 * - 보도자료 본문은 저장하지 않고, 응답 외에는 어디에도 출력하지 않는다.
 *   오류 로그에는 업종과 글자 수만 남긴다.
 * - runtime: 이 프로젝트는 cacheComponents를 켜 두었고, 이 Next.js 버전은 그 경우 runtime export를
 *   지우라고 안내한다('nodejs' 포함). 기본 런타임이 Node.js이므로 따로 지정하지 않는다.
 *   (node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/02-route-segment-config/runtime.md)
 */
export const maxDuration = 60;

// route 파일은 정해진 이름만 export할 수 있으므로 내보내지 않는다
const MAX_TEXT_LENGTH = 5000;

const RequestSchema = z.object({
  industry: z.enum(["food", "cosmetics", "medical"], {
    error: "업종(industry)은 food(식품·건강기능식품), cosmetics(화장품), medical(의료·제약) 중 하나여야 합니다.",
  }),
  text: z
    .string({ error: "보도자료 본문(text)을 문자열로 보내 주세요." })
    .trim()
    .min(1, { error: "보도자료 본문을 입력해 주세요." })
    .max(MAX_TEXT_LENGTH, { error: `보도자료는 최대 ${MAX_TEXT_LENGTH.toLocaleString()}자까지 검수할 수 있습니다.` }),
});

const NO_STORE = { "Cache-Control": "no-store" };

function errorResponse(status: number, message: string, details?: string[]) {
  return Response.json({ error: { message, ...(details ? { details } : {}) } }, { status, headers: NO_STORE });
}

/** 본문 없이 업종·글자 수·오류 종류만 남긴다 */
function logError(kind: string, industry: string | undefined, length: number | undefined, status?: number) {
  console.error(JSON.stringify({ route: "/api/review", kind, industry: industry ?? null, length: length ?? null, status }));
}

function todayKst(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });
}

export async function POST(request: Request) {
  const started = performance.now();

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorResponse(400, "요청 형식이 올바르지 않습니다. JSON으로 보내 주세요.");
  }

  const parsed = RequestSchema.safeParse(body);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => i.message);
    return errorResponse(400, details[0] ?? "입력값을 확인해 주세요.", details);
  }
  const { industry, text } = parsed.data;

  let result;
  try {
    result = await runPressCheck({ industry, text });
  } catch {
    logError("unexpected", industry, text.length);
    return errorResponse(500, "검수 중 예상하지 못한 오류가 났습니다. 잠시 후 다시 시도해 주세요.");
  }

  if (!result.ok) {
    const { kind, status } = result.error;
    logError(kind, industry, text.length, status);
    switch (kind) {
      case "config":
        return errorResponse(500, "서버 설정에 문제가 있어 검수할 수 없습니다. 관리자에게 알려 주세요.");
      case "api":
        return status === 429
          ? errorResponse(429, "요청이 많아 잠시 검수할 수 없습니다. 잠시 후 다시 시도해 주세요.")
          : errorResponse(502, "AI 검수 서비스에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.");
      case "refusal":
        return errorResponse(422, "AI가 이 보도자료의 검수를 거절했습니다. 내용을 확인한 뒤 다시 시도해 주세요.");
      case "incomplete":
        return errorResponse(422, result.error.message);
      case "parse":
        return errorResponse(502, "AI 검수 결과를 해석하지 못했습니다. 다시 시도해 주세요.");
    }
  }

  const industryFile = getCriteriaFile(industry);
  const commonFile = getCriteriaFile("common");
  const criteriaItems = getCriteriaFor(industry).map((item) => {
    const source = getSource(item.source_id);
    return {
      id: item.id,
      industry: industryFile.items.includes(item) ? industry : "common",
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

  return Response.json(
    {
      industry,
      summary: result.summary,
      findings: result.verify.findings,
      revised_text: result.revise.revised_text,
      criteria: {
        base_date: getCriteriaBaseDate(industry),
        versions: { [industry]: industryFile.version, common: commonFile.version },
        items: criteriaItems,
      },
      upcoming: getUpcomingFor(industry, todayKst()),
      evidence: {
        candidates: result.candidates,
        dismissed_candidates: result.verify.dismissed_candidates,
        raw_findings_count: result.raw_findings_count,
        removed_count: result.verify.removed.count,
        removed: result.verify.removed.items.map((r) => ({ criterion_id: r.criterion_id, reason: r.reason })),
        merged_count: result.verify.merged_count,
        revise: { applied: result.revise.applied, skipped: result.revise.skipped },
      },
      meta: {
        model: result.review.model,
        effort: result.review.effort,
        usage: result.review.usage,
        ai_ms: result.review.duration_ms,
        total_ms: Math.round(performance.now() - started),
      },
    },
    { headers: NO_STORE },
  );
}
