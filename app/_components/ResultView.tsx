"use client";

import { useMemo, useRef, useState } from "react";
import type { PolishApiResponse } from "@/lib/polish-prompt";
import type { ReviewApiError, ReviewApiResponse } from "@/lib/review-response";
import { findQuoteIssues, reviseText, type HoldReason, type ReviseResult } from "@/lib/revise";
import { RISK_ORDER, RISK_STYLE, RiskBadge, SourceTypeBadge } from "./ui";

type Finding = ReviewApiResponse["findings"][number];

/** 원문 + 위험 구절 하이라이트. 구절을 누르면 해당 카드로 이동한다. */
function HighlightedText({
  text,
  findings,
  activeId,
  onSelect,
}: {
  text: string;
  findings: Finding[];
  activeId: string | null;
  onSelect: (id: string) => void;
}) {
  const parts: React.ReactNode[] = [];
  let pos = 0;
  for (const f of [...findings].sort((a, b) => a.start - b.start)) {
    if (f.start < pos) continue; // 사후 검증에서 겹침을 정리하므로 보통 없음
    if (f.start > pos) parts.push(text.slice(pos, f.start));
    const s = RISK_STYLE[f.risk];
    parts.push(
      <a
        key={f.id}
        id={`mark-${f.id}`}
        href={`#finding-${f.id}`}
        onClick={(e) => {
          e.preventDefault();
          onSelect(f.id);
        }}
        className={`rounded-sm px-0.5 underline decoration-2 underline-offset-4 transition-colors box-decoration-clone ${s.mark} ${
          activeId === f.id ? "outline-2 outline-offset-1 outline-slate-900" : ""
        }`}
        title={`${f.id} · ${s.label} · ${f.category}`}
      >
        <sup className="mr-0.5 text-[10px] font-bold not-italic no-underline">{f.id}</sup>
        {text.slice(f.start, f.end)}
      </a>,
    );
    pos = f.end;
  }
  if (pos < text.length) parts.push(text.slice(pos));
  return <div className="whitespace-pre-wrap break-words text-[15px] leading-8 text-slate-800">{parts}</div>;
}

function FindingCard({
  f,
  criteria,
  active,
  hold,
  substantiated,
  onChoose,
  onShowInText,
}: {
  f: Finding;
  criteria: ReviewApiResponse["criteria"]["items"];
  active: boolean;
  hold?: HoldReason;
  /** 근거 자료가 있다고 고른 경우 */
  substantiated: boolean;
  onChoose: (id: string, substantiated: boolean) => void;
  onShowInText: (id: string) => void;
}) {
  const item = criteria.find((c) => c.id === f.criterion_id);
  const isDeletion = f.suggestion.trim() === "";
  return (
    <article
      id={`finding-${f.id}`}
      tabIndex={-1}
      className={`scroll-mt-24 rounded-lg border border-l-4 border-slate-200 bg-white p-4 shadow-sm outline-none transition-shadow ${
        RISK_STYLE[f.risk].border
      } ${active ? "ring-2 ring-slate-900" : ""}`}
    >
      <header className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-bold text-slate-500">{f.id}</span>
        <RiskBadge risk={f.risk} />
        <h3 className="text-sm font-semibold text-slate-900">{f.category}</h3>
        <span className="text-xs text-slate-500">{f.criterion_id}</span>
      </header>

      <blockquote className="mt-3 rounded bg-slate-50 px-3 py-2 text-sm text-slate-700">
        “{f.quote}”
        <button
          type="button"
          onClick={() => onShowInText(f.id)}
          className="ml-2 whitespace-nowrap text-xs font-medium text-blue-700 hover:underline"
        >
          원문에서 보기
        </button>
      </blockquote>

      <dl className="mt-3 grid gap-3 text-sm">
        <div>
          <dt className="text-xs font-semibold text-slate-500">이유</dt>
          <dd className="mt-0.5 text-slate-800">{f.reason}</dd>
        </div>
        <div>
          <dt className="text-xs font-semibold text-slate-500">근거</dt>
          <dd className="mt-1 flex flex-wrap items-center gap-1.5 text-slate-800">
            <SourceTypeBadge type={f.source_type} />
            <span>{f.legal_basis}</span>
          </dd>
          {item?.source_name && (
            <dd className="mt-1 text-xs text-slate-500">
              출처:{" "}
              {item.source_url ? (
                <a href={item.source_url} target="_blank" rel="noreferrer" className="text-blue-700 hover:underline">
                  {item.source_name}
                </a>
              ) : (
                item.source_name
              )}
            </dd>
          )}
          {f.related_criterion_ids.length > 0 && (
            <dd className="mt-2 rounded border border-slate-200 px-2.5 py-2 text-xs text-slate-600">
              <span className="font-semibold text-slate-500">함께 걸린 기준</span>
              <ul className="mt-1 grid gap-1">
                {f.related_criterion_ids.map((id) => {
                  const r = criteria.find((c) => c.id === id);
                  return (
                    <li key={id} className="flex flex-wrap items-center gap-1.5">
                      <span className="text-slate-500">{id}</span>
                      {r ? (
                        <>
                          <span className="font-medium text-slate-700">{r.category}</span>
                          <SourceTypeBadge type={r.source_type} />
                          <span>{r.legal_basis}</span>
                        </>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </dd>
          )}
        </div>
        <div>
          <dt className="text-xs font-semibold text-slate-500">수정안</dt>
          {f.if_substantiated ? (
            <dd className="mt-1">
              <fieldset className="grid gap-2">
                <legend className="sr-only">{f.id} 근거 자료 여부에 따른 수정안 선택</legend>
                <label className="flex cursor-pointer gap-2 rounded border border-slate-200 px-3 py-2 has-checked:border-emerald-400 has-checked:bg-emerald-50">
                  <input
                    type="radio"
                    name={`evidence-${f.id}`}
                    checked={!substantiated}
                    onChange={() => onChoose(f.id, false)}
                    className="mt-1 accent-emerald-600"
                  />
                  <span>
                    <span className="block text-xs font-semibold text-slate-600">근거 자료가 없으면</span>
                    <span className="text-slate-900">{isDeletion ? "이 구절을 삭제합니다." : f.suggestion}</span>
                  </span>
                </label>
                <label className="flex cursor-pointer gap-2 rounded border border-slate-200 px-3 py-2 has-checked:border-emerald-400 has-checked:bg-emerald-50">
                  <input
                    type="radio"
                    name={`evidence-${f.id}`}
                    checked={substantiated}
                    onChange={() => onChoose(f.id, true)}
                    className="mt-1 accent-emerald-600"
                  />
                  <span>
                    <span className="block text-xs font-semibold text-slate-600">근거 자료가 있으면</span>
                    <span className="text-slate-900">
                      {f.if_substantiated.suggestion.trim() === f.quote.trim()
                        ? "원문 그대로 써도 됩니다."
                        : f.if_substantiated.suggestion}
                    </span>
                    <span className="mt-1 block text-xs text-slate-600">필요한 근거: {f.if_substantiated.evidence}</span>
                  </span>
                </label>
              </fieldset>
              <p className="mt-1 text-xs text-slate-500">
                고른 안이 아래 수정 초안에 반영됩니다. 근거 자료는 배포 전에 실제로 갖추고 있는지 확인하세요.
              </p>
            </dd>
          ) : hold === "unchanged" ? (
            <dd className="mt-0.5 rounded border border-slate-200 bg-slate-50 px-3 py-2 text-slate-700">
              문구 수정 없음 · 배포 전에 아래 설명의 내용을 확인하세요.
            </dd>
          ) : (
            <dd className="mt-0.5 rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-950">
              {isDeletion ? "이 구절은 삭제를 권장합니다." : f.suggestion}
            </dd>
          )}
          {hold === "placeholder" && (
            <dd className="mt-1 text-xs text-amber-800">
              채워 넣어야 할 자리가 있어 수정 초안에는 넣지 않았습니다.
            </dd>
          )}
        </div>
        <div>
          <dt className="text-xs font-semibold text-slate-500">설명</dt>
          <dd className="mt-0.5 text-slate-700">{f.explanation}</dd>
        </div>
      </dl>

      <footer className="mt-3 text-[11px] text-slate-400">
        찾은 방법: {f.sources.includes("rule") ? "금지어 검사 + AI 문맥 판단" : "AI 문맥 판단"}
      </footer>
    </article>
  );
}

function EvidencePanel({ data, revise }: { data: ReviewApiResponse; revise: ReviseResult }) {
  const { evidence, meta, criteria, findings } = data;
  const dismissed = new Set(evidence.dismissed_candidates.map((c) => `${c.criterion_id}:${c.start}:${c.end}`));
  const findingAt = (start: number, end: number) => findings.find((f) => start < f.end && f.start < end);
  const reasonLabel = { unknown_criterion: "기준표에 없는 기준", quote_not_found: "원문에 없는 인용" } as const;

  return (
    <details className="group rounded-lg border border-slate-200 bg-white">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-sm font-semibold text-slate-800">
        <span>근거 패널 · 이번 검수가 어떻게 이뤄졌는지</span>
        <span className="text-xs font-normal text-slate-500 group-open:hidden">펼치기</span>
        <span className="hidden text-xs font-normal text-slate-500 group-open:inline">접기</span>
      </summary>
      <div className="grid gap-6 border-t border-slate-200 px-4 py-4 text-sm">
        <section>
          <h4 className="font-semibold text-slate-800">처리 요약</h4>
          <ul className="mt-2 grid gap-1 text-slate-700 sm:grid-cols-2">
            <li>처리 시간: {(meta.total_ms / 1000).toFixed(1)}초 (AI {(meta.ai_ms / 1000).toFixed(1)}초)</li>
            <li>
              금지어 후보 {evidence.candidates.length}개 → AI가 문제없다고 본 후보 {evidence.dismissed_candidates.length}개
            </li>
            <li>AI 지적 {evidence.raw_findings_count}건 → 최종 {findings.length}건</li>
            <li>
              사후 검증으로 뺀 항목 {evidence.removed_count}건
              {evidence.removed.length > 0 &&
                ` (${evidence.removed.map((r) => `${r.criterion_id}: ${reasonLabel[r.reason]}`).join(", ")})`}
            </li>
            <li>같은 위치라 합친 지적 {evidence.merged_count}건</li>
            <li>
              수정 초안 반영 {revise.applied}곳
              {revise.held.length > 0 && `, 원문 유지 ${revise.held.length}곳`}
              {revise.skipped > 0 && `, 건너뜀 ${revise.skipped}곳`}
              {data.checks.length > 0 && ` · 문서 전체 확인 사항 ${data.checks.length}건`}
            </li>
            <li className="text-slate-500 sm:col-span-2">
              모델 {meta.model} · 추론 강도 {meta.effort ?? "기본"}
              {meta.usage &&
                ` · 입력 ${meta.usage.input_tokens.toLocaleString()} 토큰(캐시 ${meta.usage.cached_input_tokens.toLocaleString()}) · 출력 ${meta.usage.output_tokens.toLocaleString()} 토큰`}
            </li>
          </ul>
        </section>

        <section>
          <h4 className="font-semibold text-slate-800">금지어 후보와 AI 판단</h4>
          {evidence.candidates.length === 0 ? (
            <p className="mt-2 text-slate-500">금지어 검사에서 걸린 표현이 없습니다. 지적은 모두 AI 문맥 판단입니다.</p>
          ) : (
            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[28rem] text-left text-xs">
                <thead className="text-slate-500">
                  <tr className="border-b border-slate-200">
                    <th className="py-1.5 pr-3 font-medium">기준</th>
                    <th className="py-1.5 pr-3 font-medium">걸린 표현</th>
                    <th className="py-1.5 font-medium">AI 판단</th>
                  </tr>
                </thead>
                <tbody>
                  {evidence.candidates.map((c, i) => {
                    const ok = dismissed.has(`${c.criterion_id}:${c.start}:${c.end}`);
                    const f = ok ? undefined : findingAt(c.start, c.end);
                    return (
                      <tr key={i} className="border-b border-slate-100">
                        <td className="py-1.5 pr-3 text-slate-600">{c.criterion_id}</td>
                        <td className="py-1.5 pr-3 text-slate-800">{c.word}</td>
                        <td className={`py-1.5 ${ok ? "text-slate-500" : "font-medium text-slate-900"}`}>
                          {ok ? "문제없음으로 판단" : `지적에 반영${f ? ` (${f.id})` : ""}`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section>
          <h4 className="font-semibold text-slate-800">이번 검수에 쓴 기준 항목 ({criteria.items.length}개)</h4>
          <p className="mt-1 text-xs text-slate-500">
            기준표 기준일 {criteria.base_date ?? "-"} · AI는 아래 항목만 근거로 판단하고, 근거 id와 인용은 코드로 다시 확인합니다.
          </p>
          <ul className="mt-2 divide-y divide-slate-100">
            {criteria.items.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1.5 text-xs">
                <span className="w-20 shrink-0 font-semibold text-slate-700">{c.id}</span>
                <SourceTypeBadge type={c.source_type} />
                <span className="text-slate-800">{c.category}</span>
                <span className="text-slate-400">· {c.legal_basis}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </details>
  );
}

function CopyButton({ text, targetRef }: { text: string; targetRef: React.RefObject<HTMLTextAreaElement | null> }) {
  const [copied, setCopied] = useState<"idle" | "done" | "fail">("idle");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied("done");
    } catch {
      // 클립보드 권한이 막힌 환경: 전문을 선택해 예전 방식으로 복사를 시도하고, 그래도 안 되면 Ctrl+C 안내
      targetRef.current?.select();
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch {
        ok = false;
      }
      setCopied(ok ? "done" : "fail");
    }
    setTimeout(() => setCopied("idle"), 2000);
  };
  return (
    <button
      type="button"
      onClick={copy}
      className="rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700"
    >
      {copied === "done" ? "복사했습니다" : copied === "fail" ? "선택됨, Ctrl+C로 복사" : "전체 복사"}
    </button>
  );
}

type PolishState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "rejected"; reasons: string[] }
  | { status: "done"; text: string; notes: string[]; ms: number };

function RevisedText({
  industry,
  text,
  applied,
  held,
  quoteIssues,
  onSelect,
}: {
  industry: ReviewApiResponse["industry"];
  text: string;
  applied: number;
  held: Finding[];
  /** 수정으로 따옴표 짝이 새로 깨진 줄 (앞부분) */
  quoteIssues: string[];
  onSelect: (id: string) => void;
}) {
  const [polish, setPolish] = useState<PolishState>({ status: "idle" });
  const [tab, setTab] = useState<"draft" | "polished">("draft");
  const ref = useRef<HTMLTextAreaElement>(null);
  const shown = tab === "polished" && polish.status === "done" ? polish.text : text;

  const runPolish = async () => {
    setPolish({ status: "loading" });
    try {
      const res = await fetch("/api/polish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ industry, draft: text, check_items: held.map((f) => f.quote) }),
        signal: AbortSignal.timeout(160_000),
      });
      const body = (await res.json().catch(() => null)) as PolishApiResponse | ReviewApiError | null;
      if (!res.ok || !body || "error" in body) {
        const message = body && "error" in body ? body.error.message : `문장을 다듬지 못했습니다 (HTTP ${res.status}).`;
        setPolish({ status: "error", message });
        return;
      }
      if (!body.verified) {
        setPolish({ status: "rejected", reasons: body.reasons });
        return;
      }
      setPolish({ status: "done", text: body.polished_text, notes: body.notes, ms: body.meta.ai_ms });
      setTab("polished");
    } catch (err) {
      const timeout = err instanceof DOMException && err.name === "TimeoutError";
      setPolish({
        status: "error",
        message: timeout ? "시간이 너무 오래 걸려 중단했습니다. 다시 시도해 주세요." : "서버에 연결하지 못했습니다.",
      });
    }
  };

  const tabCls = (on: boolean) =>
    `rounded-md px-3 py-1 text-sm font-medium ${on ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`;

  return (
    <section className="rounded-lg border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold text-slate-900">수정 초안</h3>
        <div className="flex flex-wrap items-center gap-2">
          {polish.status !== "done" && (
            <button
              type="button"
              onClick={runPolish}
              disabled={polish.status === "loading"}
              className="inline-flex items-center gap-2 rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {polish.status === "loading" && (
                <span className="size-3.5 animate-spin rounded-full border-2 border-slate-300 border-t-slate-700" aria-hidden />
              )}
              {polish.status === "loading" ? "다듬는 중…" : polish.status === "idle" ? "문장 다듬기" : "다시 다듬기"}
            </button>
          )}
          <CopyButton text={shown} targetRef={ref} />
        </div>
      </div>
      <p className="mt-1 text-xs text-slate-500">
        수정안 {applied}곳을 반영한 초안입니다. 배포 전에 문맥에 맞는지 읽어 보고 다듬어 쓰세요.
        {polish.status === "idle" && " '문장 다듬기'를 누르면 AI가 연결이 어색한 곳만 고칩니다(10~20초)."}
      </p>

      {polish.status === "error" && (
        <p role="alert" className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
          {polish.message}
        </p>
      )}
      {polish.status === "rejected" && (
        <div role="alert" className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
          <p className="font-semibold">다듬은 결과가 검증을 통과하지 못해 쓰지 않았습니다. 아래 수정 초안을 그대로 쓰세요.</p>
          <ul className="mt-1 list-disc pl-5 text-amber-900">
            {polish.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </div>
      )}

      {quoteIssues.length > 0 && (
        <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
          <p className="font-semibold">따옴표 짝이 맞지 않는 문장 {quoteIssues.length}곳이 있습니다. 배포 전에 확인하세요.</p>
          <ul className="mt-1 list-disc pl-5 text-amber-900">
            {quoteIssues.map((q) => (
              <li key={q}>{q}</li>
            ))}
          </ul>
        </div>
      )}

      {held.length > 0 && (
        <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950">
          <p className="font-semibold">수정 초안에 반영하지 않은 확인 사항 {held.length}건</p>
          <ul className="mt-1 grid gap-1">
            {held.map((f) => (
              <li key={f.id}>
                <button
                  type="button"
                  onClick={() => onSelect(f.id)}
                  className="mr-1 text-xs font-bold text-amber-900 hover:underline"
                >
                  {f.id}
                </button>
                <span className="font-medium">{f.category}</span>
                <span className="text-amber-900"> — {f.explanation}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {polish.status === "done" && (
        <div className="mt-3 flex flex-col gap-2">
          <div role="tablist" aria-label="초안 비교" className="flex gap-1">
            <button type="button" role="tab" aria-selected={tab === "draft"} onClick={() => setTab("draft")} className={tabCls(tab === "draft")}>
              수정 초안
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "polished"}
              onClick={() => setTab("polished")}
              className={tabCls(tab === "polished")}
            >
              다듬은 초안
            </button>
          </div>
          {tab === "polished" && (
            <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-950">
              <p className="font-semibold">
                AI가 연결·흐름만 다듬었고, 새 수치·금지어·따옴표 안 문구 변경·확인 사항 누락이 없는지 코드로 확인했습니다 (
                {(polish.ms / 1000).toFixed(1)}초).
              </p>
              {polish.notes.length > 0 && (
                <ul className="mt-1 list-disc pl-5">
                  {polish.notes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      <textarea
        ref={ref}
        readOnly
        value={shown}
        rows={Math.min(24, Math.max(8, shown.split("\n").length + 2))}
        className="mt-3 w-full resize-y rounded-md border border-slate-200 bg-slate-50 p-3 text-sm leading-7 text-slate-800"
        aria-label={tab === "polished" && polish.status === "done" ? "다듬은 초안 전문" : "수정 초안 전문"}
      />
    </section>
  );
}

function ChecksPanel({ checks }: { checks: ReviewApiResponse["checks"] }) {
  return (
    <section aria-label="배포 전 확인 사항" className="rounded-lg border border-sky-200 bg-sky-50 p-4 text-sm">
      <h3 className="font-semibold text-sky-950">배포 전 확인 사항 {checks.length}건</h3>
      <p className="mt-0.5 text-xs text-sky-900">
        특정 문장의 문제가 아니라 보도자료 전체에 대해 확인하거나 보완할 내용입니다. 원문에 표시하지 않았습니다.
        보도자료 자체는 광고가 아닐 수 있지만, 매체에 그대로 게재되거나 홈페이지·SNS 등 자사 채널에 다시 쓰면 광고 규제가 적용될 수 있습니다.
      </p>
      <ul className="mt-3 grid gap-3">
        {checks.map((c) => (
          <li key={c.id} className="rounded-md border border-sky-100 bg-white px-3 py-2">
            <p className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-bold text-slate-500">{c.id}</span>
              <span className="font-semibold text-slate-900">{c.category}</span>
              <span className="text-xs text-slate-500">{c.criterion_id}</span>
            </p>
            <p className="mt-1 text-slate-900">{c.what_to_check}</p>
            <p className="mt-1 text-xs text-slate-600">{c.reason}</p>
            <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
              <SourceTypeBadge type={c.source_type} />
              <span>{c.legal_basis}</span>
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ResultView({ data, text, stale }: { data: ReviewApiResponse; text: string; stale: boolean }) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const counts = useMemo(
    () => Object.fromEntries(RISK_ORDER.map((r) => [r, data.findings.filter((f) => f.risk === r).length])),
    [data.findings],
  );
  const cards = useMemo(
    () => [...data.findings].sort((a, b) => a.start - b.start),
    [data.findings],
  );

  // 근거 자료가 있다고 고른 지적 id. 고를 때마다 수정 초안을 브라우저에서 다시 만든다 (AI 호출 없음)
  const [substantiated, setSubstantiated] = useState<Set<string>>(() => new Set());
  const choose = (id: string, yes: boolean) =>
    setSubstantiated((prev) => {
      const next = new Set(prev);
      if (yes) next.add(id);
      else next.delete(id);
      return next;
    });
  const draft = useMemo(
    () =>
      reviseText(
        text,
        data.findings.map((f) =>
          f.if_substantiated && substantiated.has(f.id) ? { ...f, suggestion: f.if_substantiated.suggestion } : f,
        ),
      ),
    [text, data.findings, substantiated],
  );
  const holdById = useMemo(
    () => new Map(draft.held.flatMap((h) => (h.id ? [[h.id, h.reason] as const] : []))),
    [draft.held],
  );
  const quoteIssues = useMemo(() => findQuoteIssues(text, draft.revised_text), [text, draft.revised_text]);
  // 근거가 있다고 골라 원문을 그대로 쓰는 지적은 확인 사항이 아니다
  const heldFindings = cards.filter((f) => holdById.has(f.id) && !substantiated.has(f.id));

  const goToCard = (id: string) => {
    setActiveId(id);
    const el = document.getElementById(`finding-${id}`);
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
    el?.focus({ preventScroll: true });
  };
  const goToMark = (id: string) => {
    setActiveId(id);
    document.getElementById(`mark-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  return (
    <div className="flex flex-col gap-6">
      {stale && (
        <p className="rounded-md border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900">
          검수한 뒤 입력 내용이나 업종이 바뀌었습니다. 아래 결과는 이전 입력 기준이니 다시 검수해 주세요.
        </p>
      )}

      <section className="rounded-lg border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <h2 className="text-lg font-bold text-slate-900">
            검수 결과 {data.findings.length > 0 ? `${data.findings.length}건` : ""}
          </h2>
          {data.findings.length > 0 && (
            <ul className="flex flex-wrap gap-2" aria-label="위험도별 건수">
              {RISK_ORDER.map((r) => (
                <li key={r} className="flex items-center gap-1 text-sm text-slate-600">
                  <RiskBadge risk={r} /> {counts[r]}
                </li>
              ))}
            </ul>
          )}
        </div>
        <p className="mt-2 text-sm leading-6 text-slate-700">{data.summary}</p>
      </section>

      {data.checks.length > 0 && <ChecksPanel checks={data.checks} />}

      {data.findings.length === 0 ? (
        <section className="rounded-lg border border-emerald-200 bg-emerald-50 p-5 text-sm text-emerald-950">
          <p className="font-semibold">기준표 기준으로 지적할 표현을 찾지 못했습니다.</p>
          <p className="mt-1 text-emerald-900">
            발견되지 않았다고 적법한 것은 아닙니다. 의료광고 사전 심의, 건강기능식품 표시·광고 심의 등 필요한 절차는 따로 확인해
            주세요.
          </p>
        </section>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <section className="rounded-lg border border-slate-200 bg-white p-4 lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:self-start lg:overflow-y-auto">
            <h3 className="mb-2 text-sm font-semibold text-slate-500">원문 (구절을 누르면 설명으로 이동)</h3>
            <HighlightedText text={text} findings={data.findings} activeId={activeId} onSelect={goToCard} />
          </section>
          <section className="flex flex-col gap-4" aria-label="지적 카드">
            {cards.map((f) => (
              <FindingCard
                key={f.id}
                f={f}
                criteria={data.criteria.items}
                active={activeId === f.id}
                hold={substantiated.has(f.id) ? undefined : holdById.get(f.id)}
                substantiated={substantiated.has(f.id)}
                onChoose={choose}
                onShowInText={goToMark}
              />
            ))}
          </section>
        </div>
      )}

      {data.findings.length > 0 && (
        <RevisedText
          key={draft.revised_text}
          industry={data.industry}
          text={draft.revised_text}
          applied={draft.applied}
          held={heldFindings}
          quoteIssues={quoteIssues}
          onSelect={goToCard}
        />
      )}

      <EvidencePanel data={data} revise={draft} />
    </div>
  );
}
