# PressCheck (프레스체크)

보도자료 규제 검수·코칭 웹앱. 사용자가 업종(식품·건강기능식품, 화장품, 의료·제약)을 고르고 보도자료를 붙여넣으면,
업종별 검수 기준표(`data/criteria`)를 근거로 규제 위반 소지 표현을 찾아 이유·근거·위험도·수정안을 보여준다.

- 스택: Next.js(App Router) + TypeScript + Tailwind CSS
- 검수 AI: OpenAI 공식 SDK의 Responses API + Structured Outputs(zod)
- 데이터베이스와 RAG 프레임워크는 쓰지 않는다.
- 폴더: `app/` 화면·API 라우트, `lib/` 서버 로직, `data/criteria/` 업종별 기준표, `data/sources.json` 출처 목록,
  `data/upcoming.json` 시행 예정 규제, `eval/` 평가셋·결과, `scripts/` 보조 스크립트, `docs/` 문서
- Next.js 버전별 주의사항은 @AGENTS.md 참고

## 반드시 지킬 규칙

1. 사용자가 입력한 보도자료는 저장하거나 로그에 남기지 않는다.
2. API 키는 서버 코드에서만 쓰고 브라우저로 보내지 않는다. (`lib/env.ts`는 `server-only`, `NEXT_PUBLIC_` 접두사 금지)
3. AI는 `data/criteria`의 기준 항목만 근거로 판단하고, AI 결과의 기준 id와 원문 인용은 반드시 코드로 검증한다.
4. OpenAI 모델 ID는 환경 변수(`OPENAI_MODEL_REVIEW`, `OPENAI_MODEL_SUMMARY`)로만 지정한다. gpt-4o, gpt-5 계열 같은 예전 모델명을 쓰지 않는다.
5. `data/criteria` 내용은 사람 확인 없이 바꾸지 않는다.
6. 각 단계가 끝나면 `DEVLOG.md`에 "날짜 — 문제 또는 결정 → 해결 또는 근거"를 한 줄씩 추가한다.

## 보안 메모

- `docs/` 안의 기획서 PDF는 개인정보(이름·학번)가 있어 `.gitignore`로 제외한다. 로컬에서 읽는 것은 괜찮다.
- `.env.local`(실제 키)은 커밋하지 않는다. `.env.example`에는 변수명만 둔다.
