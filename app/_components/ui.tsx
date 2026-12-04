import type { Risk, SourceType } from "@/lib/criteria";

/** 위험도별 표시 (원문 하이라이트·배지·카드 테두리) */
export const RISK_STYLE: Record<Risk, { label: string; badge: string; mark: string; border: string; dot: string }> = {
  high: {
    label: "높음",
    badge: "bg-red-50 text-red-700 ring-red-200",
    mark: "bg-red-100 text-red-900 decoration-red-400 hover:bg-red-200",
    border: "border-l-red-500",
    dot: "bg-red-500",
  },
  medium: {
    label: "중간",
    badge: "bg-amber-50 text-amber-800 ring-amber-200",
    mark: "bg-amber-100 text-amber-950 decoration-amber-500 hover:bg-amber-200",
    border: "border-l-amber-500",
    dot: "bg-amber-500",
  },
  review: {
    label: "확인 권장",
    badge: "bg-sky-50 text-sky-800 ring-sky-200",
    mark: "bg-sky-100 text-sky-950 decoration-sky-500 hover:bg-sky-200",
    border: "border-l-sky-500",
    dot: "bg-sky-500",
  },
};

export const RISK_ORDER: Risk[] = ["high", "medium", "review"];

export const SOURCE_TYPE_LABEL: Record<SourceType, { label: string; cls: string }> = {
  law: { label: "법령", cls: "bg-slate-800 text-white" },
  notice: { label: "고시", cls: "bg-slate-200 text-slate-800" },
  guideline: { label: "가이드라인", cls: "bg-white text-slate-700 ring-1 ring-slate-300" },
};

export function RiskBadge({ risk }: { risk: Risk }) {
  const s = RISK_STYLE[risk];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ${s.badge}`}>
      <span className={`size-1.5 rounded-full ${s.dot}`} aria-hidden />
      {s.label}
    </span>
  );
}

export function SourceTypeBadge({ type }: { type: SourceType }) {
  const s = SOURCE_TYPE_LABEL[type];
  return <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${s.cls}`}>{s.label}</span>;
}
