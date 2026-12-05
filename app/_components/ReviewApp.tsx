"use client";

import { useRef, useState } from "react";
import type { ReviewIndustry } from "@/lib/criteria-data";
import type { PageData } from "@/lib/page-data";
import type { ReviewApiError, ReviewApiResponse } from "@/lib/review-response";
import { ResultView } from "./ResultView";

const MAX = 5000;

type State =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string; details?: string[] }
  | { status: "done"; data: ReviewApiResponse; text: string; industry: ReviewIndustry };

export function ReviewApp({ pageData }: { pageData: PageData }) {
  const [industry, setIndustry] = useState<ReviewIndustry>("food");
  const [text, setText] = useState("");
  const [state, setState] = useState<State>({ status: "idle" });
  const resultRef = useRef<HTMLDivElement>(null);

  const current = pageData.industries.find((i) => i.id === industry)!;
  const length = text.length;
  const tooLong = length > MAX;
  const empty = text.trim().length === 0;
  const loading = state.status === "loading";

  // 결과가 있으면 API가 오늘 기준으로 거른 시행 예정 규제를, 없으면 파일의 목록을 보여 준다
  const upcoming =
    state.status === "done" && state.industry === industry
      ? state.data.upcoming
      : pageData.upcoming.filter((u) => u.industry === industry || u.industry === "common");

  const loadExample = () => {
    if (text.trim() && text !== current.example && !window.confirm("입력한 내용을 예시 보도자료로 바꿀까요?")) return;
    setText(current.example);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (empty || tooLong || loading) return;
    setState({ status: "loading" });
    try {
      const res = await fetch("/api/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ industry, text }),
        signal: AbortSignal.timeout(160_000),
      });
      const body = (await res.json().catch(() => null)) as ReviewApiResponse | ReviewApiError | null;
      if (!res.ok || !body || "error" in body) {
        const err = body && "error" in body ? body.error : null;
        setState({
          status: "error",
          message: err?.message ?? `검수하지 못했습니다 (HTTP ${res.status}). 잠시 후 다시 시도해 주세요.`,
          details: err?.details && err.details.length > 1 ? err.details : undefined,
        });
        return;
      }
      setState({ status: "done", data: body, text, industry });
      requestAnimationFrame(() => resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
    } catch (err) {
      const timeout = err instanceof DOMException && err.name === "TimeoutError";
      setState({
        status: "error",
        message: timeout
          ? "검수 시간이 너무 오래 걸려 중단했습니다. 보도자료를 나눠서 다시 시도해 주세요."
          : "서버에 연결하지 못했습니다. 인터넷 연결을 확인하고 다시 시도해 주세요.",
      });
    }
  };

  const stale = state.status === "done" && (state.text !== text || state.industry !== industry);

  return (
    <div className="flex flex-col gap-6">
      {/* 기준표 기준일·시행 예정 개정 */}
      <section
        aria-label="기준표 정보"
        className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm sm:flex-row sm:items-start sm:gap-6"
      >
        <p className="shrink-0 text-slate-700">
          <span className="font-semibold text-slate-900">기준표 기준일</span> {current.base_date ?? "-"}
          <span className="text-slate-500"> ({current.label} + 공통)</span>
        </p>
        <div className="min-w-0 text-slate-700">
          <span className="font-semibold text-slate-900">시행 예정 개정</span>{" "}
          {upcoming.length === 0 ? (
            <span className="text-slate-500">없음</span>
          ) : (
            <ul className="mt-1 grid gap-1">
              {upcoming.map((u) => (
                <li key={u.id}>
                  <span className="mr-1 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-900">
                    {u.effective_date} 시행
                  </span>
                  {u.title}
                  <span className="block text-xs text-slate-500">{u.summary}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <form
        onSubmit={submit}
        className="flex flex-col gap-5 rounded-lg border border-slate-200 bg-white p-4 shadow-sm sm:p-6"
      >
        <fieldset disabled={loading} className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-semibold text-slate-900">1. 업종 선택</legend>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {pageData.industries.map((item) => (
              <label
                key={item.id}
                className="flex cursor-pointer items-center gap-2 rounded-md border border-slate-300 px-3 py-2.5 text-sm has-checked:border-blue-600 has-checked:bg-blue-50 has-checked:font-semibold has-disabled:cursor-not-allowed"
              >
                <input
                  type="radio"
                  name="industry"
                  value={item.id}
                  checked={industry === item.id}
                  onChange={() => setIndustry(item.id)}
                  className="accent-blue-600"
                />
                {item.label}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <label htmlFor="press-release" className="text-sm font-semibold text-slate-900">
              2. 보도자료 붙여넣기
            </label>
            <button
              type="button"
              onClick={loadExample}
              disabled={loading}
              className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {current.label} 예시 불러오기
            </button>
          </div>
          <textarea
            id="press-release"
            value={text}
            onChange={(e) => setText(e.target.value)}
            disabled={loading}
            rows={14}
            placeholder="검수할 보도자료 본문을 붙여넣으세요. (최대 5,000자)"
            aria-describedby="press-release-help"
            aria-invalid={tooLong}
            className={`w-full resize-y rounded-md border p-3 text-sm leading-7 focus:outline-none focus:ring-2 disabled:bg-slate-50 ${
              tooLong ? "border-red-400 focus:ring-red-200" : "border-slate-300 focus:border-blue-600 focus:ring-blue-100"
            }`}
          />
          <div id="press-release-help" className="flex flex-wrap justify-between gap-2 text-xs">
            <p className="text-slate-500">입력한 보도자료는 저장하거나 기록하지 않습니다. 예시는 가상의 보도자료입니다.</p>
            <p className={tooLong ? "font-semibold text-red-600" : "text-slate-500"} aria-live="polite">
              {length.toLocaleString()} / {MAX.toLocaleString()}자{tooLong && " · 5,000자 이하로 줄여 주세요"}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={empty || tooLong || loading}
            className="inline-flex items-center gap-2 rounded-md bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading && (
              <span className="size-4 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden />
            )}
            {loading ? "검수 중…" : "검수하기"}
          </button>
          {loading && <p className="text-sm text-slate-500">보통 20~30초 걸리며, 지적할 곳이 많은 긴 글은 1분 넘게 걸릴 수 있습니다.</p>}
        </div>
      </form>

      <div ref={resultRef} className="scroll-mt-4" aria-live="polite">
        {state.status === "error" && (
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900">
            <p className="font-semibold">{state.message}</p>
            {state.details && (
              <ul className="mt-1 list-disc pl-5">
                {state.details.map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        {state.status === "loading" && (
          <div className="grid gap-3" aria-label="검수 중">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-20 animate-pulse rounded-lg bg-slate-200/70" />
            ))}
          </div>
        )}
        {state.status === "done" && <ResultView data={state.data} text={state.text} stale={stale} />}
      </div>
    </div>
  );
}
