import { getPageData } from "@/lib/page-data";
import { ReviewApp } from "./_components/ReviewApp";

export default function Home() {
  const pageData = getPageData();
  return (
    <>
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-4 py-8 sm:px-6 sm:py-10">
        <header className="flex flex-col gap-1">
          <p className="text-sm font-semibold text-blue-700">PressCheck</p>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">프레스체크</h1>
          <p className="max-w-3xl text-sm leading-6 text-slate-600 sm:text-base">
            업종을 고르고 보도자료를 붙여넣으면, 업종별 검수 기준표를 근거로 규제 위반 소지가 있는 표현과
            이유·근거·위험도·수정안을 보여드립니다.
          </p>
        </header>
        <ReviewApp pageData={pageData} />
      </main>
      <footer className="border-t border-slate-200 bg-white">
        <p className="mx-auto max-w-6xl px-4 py-5 text-xs leading-5 text-slate-500 sm:px-6">
          프레스체크는 법률 자문이 아닌 점검 보조 도구이며, 발견되지 않았다고 적법한 것은 아닙니다. 의료광고 사전 심의 등
          법정 절차를 대신하지 않습니다.
        </p>
      </footer>
    </>
  );
}
