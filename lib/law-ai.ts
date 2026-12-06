import "server-only";
import { zodTextFormat } from "openai/helpers/zod";
import { serverEnv } from "./env";
import { classifyApiError, findRefusal, getClient, readEffort, toUsage, type AiUsage } from "./openai-client";
import { LawDraftSchema, verifyDraft, type CriterionRef, type LawDraft } from "./law-text";

/**
 * 법령·고시 개정 초안 (scripts/check-laws.ts --ai).
 * 개정 전후 바뀐 조문과 그 출처를 쓰는 기준 항목을 주고, 바뀐 내용 요약·영향 기준 id·기준표 수정 초안을 받는다.
 * - 모델은 OPENAI_MODEL_SUMMARY (환경 변수로만 지정), store: false
 * - 결과의 기준 id는 verifyDraft로 코드 검증한다. 기준표 반영은 PR에서 사람이 원문과 대조해 확인한 뒤 병합한다.
 */

export const LAW_DRAFT_INSTRUCTIONS = `당신은 보도자료 규제 검수 서비스의 기준표 관리 보조자다.
법령 또는 고시가 개정되어, 개정 전후로 바뀐 조문과 그 출처를 근거로 쓰는 기준 항목이 주어진다.

할 일
1. summary: 무엇이 바뀌었는지 한국어 3~6문장으로 요약한다. 조문 번호를 적고, 표시·광고 규제와 관계있는 변경을 먼저 쓴다. 단순 자구 수정·조문 이동·다른 분야 변경이면 그렇다고 쓴다.
2. affected: 주어진 기준 항목 중 이번 개정으로 내용(rule)이나 근거 조문(legal_basis)을 다시 봐야 하는 항목만 고르고 이유를 쓴다. 관계없으면 빈 배열.
3. edits: 고쳐야 할 항목은 rule 또는 legal_basis의 새 문장 전체를 쓴다.
   - 조문 번호가 바뀌었으면 legal_basis만 고친다.
   - rule은 개정 후 조문에 근거가 있을 때만 고치고, 기존 문체(~하지 않는다)와 길이를 따른다.
   - 근거가 불확실하면 고치지 말고 needs_human에 적는다.
4. needs_human: 원문(별표·부칙·시행일 등)을 사람이 확인해야 하는 점.

규칙
- 주어진 기준 항목 id만 쓴다. 새 항목을 만들지 않는다.
- 주어진 조문에 없는 내용을 지어내지 않는다. 조문이 잘려 있으면 needs_human에 적는다.
- 이 결과는 초안이며 사람이 원문과 대조해 확인한 뒤 반영한다.`;

export function buildLawDraftMessage(input: {
  sourceName: string;
  revision: string;
  announcedOn: string;
  effectiveOn: string;
  changesText: string;
  truncated: boolean;
  criteria: CriterionRef[];
}): string {
  const items = input.criteria.map((c) => `- ${c.id}\n  rule: ${c.rule}\n  legal_basis: ${c.legal_basis}`).join("\n");
  return [
    `## 개정된 출처\n${input.sourceName} (${input.revision}, 공포·발령 ${input.announcedOn}, 시행 ${input.effectiveOn})`,
    `## 바뀐 조문${input.truncated ? " (일부 잘림)" : ""}\n${input.changesText || "(조문 본문 차이를 찾지 못함 — 부칙·서식만 바뀌었을 수 있음)"}`,
    `## 이 출처를 근거로 쓰는 기준 항목\n${items || "(없음)"}`,
  ].join("\n\n");
}

export type LawDraftResult =
  | { ok: true; draft: LawDraft; dropped: string[]; model: string; usage: AiUsage | null }
  | { ok: false; message: string; model: string };

export async function draftLawUpdate(input: Parameters<typeof buildLawDraftMessage>[0]): Promise<LawDraftResult> {
  let model = "";
  try {
    model = serverEnv.modelSummary();
    const effort = readEffort();
    const response = await getClient().responses.parse({
      model,
      ...(effort ? { reasoning: { effort } } : {}),
      max_output_tokens: 8000,
      prompt_cache_key: "presscheck-law-draft",
      store: false,
      input: [
        { role: "developer", content: LAW_DRAFT_INSTRUCTIONS },
        { role: "user", content: buildLawDraftMessage(input) },
      ],
      text: { format: zodTextFormat(LawDraftSchema, "law_update_draft") },
    });
    const refusal = findRefusal(response.output);
    if (refusal !== null) return { ok: false, message: `AI가 응답을 거절함: ${refusal}`, model };
    if (response.status === "incomplete" || !response.output_parsed) {
      return { ok: false, message: `응답이 완료되지 않음 (${response.incomplete_details?.reason ?? "파싱 실패"})`, model };
    }
    const { draft, dropped } = verifyDraft(response.output_parsed, input.criteria);
    return { ok: true, draft, dropped, model, usage: toUsage(response.usage) };
  } catch (e) {
    return { ok: false, message: classifyApiError(e)?.message ?? (e as Error).message, model };
  }
}
