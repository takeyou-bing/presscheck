import type { Source } from "./criteria";

/**
 * 법령·고시 개정 확인 (scripts/check-laws.ts)에서 쓰는 순수 함수. 네트워크·파일을 다루지 않아 테스트에서 바로 쓴다.
 *
 * 국가법령정보 공동활용 Open API (https://open.law.go.kr/LSO/openApi/guideList.do)
 * - 현행법령(공포일) 목록 조회: GET https://www.law.go.kr/DRF/lawSearch.do?OC=&target=law&type=JSON&query=
 *   응답 LawSearch.law[] — 법령ID, 법령일련번호, 법령명한글, 공포일자, 공포번호, 시행일자, 제개정구분명, 현행연혁코드
 * - 행정규칙 목록 조회: GET https://www.law.go.kr/DRF/lawSearch.do?OC=&target=admrul&type=JSON&query=
 *   응답 AdmRulSearch.admrul[] — 행정규칙ID, 행정규칙일련번호, 행정규칙명, 발령일자, 발령번호, 시행일자, 제개정구분명, 현행연혁구분
 * 결과가 1건이면 배열이 아니라 객체 하나로 온다.
 */

export type LawTarget = "law" | "admrul";

/** API 응답 한 건을 법령·행정규칙 공통 모양으로 바꾼 것 */
export type LawRecord = {
  id: string;
  name: string;
  serial: string;
  announced_on: string;
  number: string;
  effective_on: string;
  revision: string;
  /** 현행 / 연혁 */
  status: string;
};

export type ApiLatest = NonNullable<Source["api_latest"]>;

export function targetFor(type: Source["type"]): LawTarget | null {
  if (type === "law") return "law";
  if (type === "notice") return "admrul";
  return null;
}

/** "20261127" → "2026-11-27" (형식이 다르면 빈 문자열) */
export function toIsoDate(yyyymmdd: unknown): string {
  const s = String(yyyymmdd ?? "").trim();
  return /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : "";
}

/** 출처 이름에서 검색어를 만든다: 끝의 괄호 설명(소관 기관 등)을 뗀다 */
export function queryName(name: string): string {
  return name.replace(/\s*\([^)]*\)\s*$/, "").trim();
}

/** 이름 비교용: 괄호 설명·공백을 지우고 가운뎃점 표기(·, ㆍ, ・)를 하나로 맞춘다 */
export function normalizeName(name: string): string {
  return queryName(name).replace(/[·ㆍ・]/g, "·").replace(/\s+/g, "");
}

function str(v: unknown): string {
  return v === undefined || v === null ? "" : String(v).trim();
}

/** 목록 조회 응답(JSON)에서 레코드를 꺼낸다. 응답 모양이 다르면 오류를 던진다. */
export function parseSearchResponse(target: LawTarget, body: unknown): LawRecord[] {
  const root = (body as Record<string, unknown> | null)?.[target === "law" ? "LawSearch" : "AdmRulSearch"] as
    | Record<string, unknown>
    | undefined;
  if (!root || typeof root !== "object") throw new Error("예상한 응답 형식이 아닙니다 (인증값·신청 IP 확인 필요)");
  const raw = root[target];
  const rows = (Array.isArray(raw) ? raw : raw ? [raw] : []) as Record<string, unknown>[];
  return rows.map((r) =>
    target === "law"
      ? {
          id: str(r["법령ID"]),
          name: str(r["법령명한글"]),
          serial: str(r["법령일련번호"]),
          announced_on: toIsoDate(r["공포일자"]),
          number: str(r["공포번호"]),
          effective_on: toIsoDate(r["시행일자"]),
          revision: str(r["제개정구분명"]),
          status: str(r["현행연혁코드"]),
        }
      : {
          id: str(r["행정규칙ID"]),
          name: str(r["행정규칙명"]),
          serial: str(r["행정규칙일련번호"]),
          announced_on: toIsoDate(r["발령일자"]),
          number: str(r["발령번호"]),
          effective_on: toIsoDate(r["시행일자"]),
          revision: str(r["제개정구분명"]),
          status: str(r["현행연혁구분"]),
        },
  );
}

export type MatchResult =
  | { ok: true; record: LawRecord }
  | { ok: false; reason: "not_found" | "ambiguous"; candidates: LawRecord[] };

/**
 * 검색 결과에서 출처에 해당하는 레코드를 고른다.
 * - law_id가 있으면 ID가 같은 것 (현행 우선)
 * - law_id가 없으면(초기화) 이름이 정확히 같은 현행 레코드. 둘 이상이면 고르지 않는다.
 */
export function pickRecord(source: Pick<Source, "name" | "law_id">, records: LawRecord[]): MatchResult {
  const current = (xs: LawRecord[]) => {
    const now = xs.filter((r) => r.status === "현행" || r.status === "");
    return now.length ? now : xs;
  };
  if (source.law_id) {
    const byId = current(records.filter((r) => r.id === source.law_id));
    if (byId.length) return { ok: true, record: byId[0] };
    return { ok: false, reason: "not_found", candidates: records.slice(0, 5) };
  }
  const want = normalizeName(source.name);
  const byName = current(records.filter((r) => normalizeName(r.name) === want));
  if (byName.length === 1) return { ok: true, record: byName[0] };
  if (byName.length > 1) return { ok: false, reason: "ambiguous", candidates: byName };
  return { ok: false, reason: "not_found", candidates: records.slice(0, 5) };
}

/** 저장된 값과 비교할 항목과 화면 표시 이름 */
const FIELDS: { key: keyof Omit<ApiLatest, "checked_on">; label: (t: LawTarget) => string }[] = [
  { key: "serial", label: (t) => (t === "law" ? "법령일련번호" : "행정규칙일련번호") },
  { key: "announced_on", label: (t) => (t === "law" ? "공포일" : "발령일") },
  { key: "number", label: (t) => (t === "law" ? "공포번호" : "발령번호") },
  { key: "effective_on", label: () => "시행일" },
  { key: "revision", label: () => "제개정구분" },
];

export type FieldChange = { field: string; before: string; after: string };

/** 저장된 api_latest와 새로 조회한 레코드의 차이. 저장된 값이 없으면 모든 항목이 새 값이다. */
export function diffLatest(target: LawTarget, saved: ApiLatest | undefined, record: LawRecord): FieldChange[] {
  return FIELDS.flatMap(({ key, label }) => {
    const before = saved?.[key] ?? "";
    const after = record[key];
    return before === after ? [] : [{ field: label(target), before: before || "(없음)", after: after || "(없음)" }];
  });
}

export function toApiLatest(record: LawRecord, checkedOn: string): ApiLatest {
  return {
    serial: record.serial,
    announced_on: record.announced_on,
    number: record.number,
    effective_on: record.effective_on,
    revision: record.revision,
    checked_on: checkedOn,
  };
}

/** 저장된 값이 있는데 일련번호나 공포(발령)일이 바뀌었으면 개정으로 본다 */
export function isRevised(saved: ApiLatest | undefined, record: LawRecord): boolean {
  return !!saved && (saved.serial !== record.serial || saved.announced_on !== record.announced_on);
}
