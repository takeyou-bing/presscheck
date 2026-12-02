const INDUSTRIES = [
  { id: "food", label: "식품·건강기능식품" },
  { id: "cosmetics", label: "화장품" },
  { id: "medical", label: "의료·제약" },
] as const;

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 px-6 py-12">
      <header className="flex flex-col gap-2">
        <p className="text-sm font-semibold text-blue-700">PressCheck</p>
        <h1 className="text-3xl font-bold tracking-tight">프레스체크</h1>
        <p className="text-slate-600">
          업종을 고르고 보도자료를 붙여넣으면, 업종별 검수 기준표를 근거로 규제 위반 소지가 있는
          표현과 이유·근거·위험도·수정안을 보여드립니다.
        </p>
      </header>

      <section className="flex flex-col gap-6 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-2 text-sm font-semibold">1. 업종 선택</legend>
          <div className="flex flex-wrap gap-3">
            {INDUSTRIES.map((item, i) => (
              <label
                key={item.id}
                className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-sm has-[:checked]:border-blue-600 has-[:checked]:bg-blue-50"
              >
                <input type="radio" name="industry" value={item.id} defaultChecked={i === 0} />
                {item.label}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="flex flex-col gap-2">
          <label htmlFor="press-release" className="text-sm font-semibold">
            2. 보도자료 붙여넣기
          </label>
          <textarea
            id="press-release"
            rows={12}
            placeholder="검수할 보도자료 본문을 붙여넣으세요."
            className="w-full resize-y rounded-lg border border-slate-300 p-3 text-sm leading-6 focus:border-blue-600 focus:outline-none"
          />
          <p className="text-xs text-slate-500">입력한 보도자료는 저장하거나 기록하지 않습니다.</p>
        </div>

        <button
          type="button"
          disabled
          className="self-start rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
        >
          검수하기 (준비 중)
        </button>
      </section>
    </main>
  );
}
