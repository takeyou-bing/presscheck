# DEVLOG

형식: 날짜 — 문제 또는 결정 → 해결 또는 근거

- 2026-12-02 — 프로젝트 초기화 방식 결정 → 기존 파일(docs/, .env.local.txt) 보존을 위해 create-next-app을 임시 폴더에 만든 뒤 충돌 없이 복사(Next.js 16.4.6, React 19, Tailwind v4, TypeScript)
- 2026-12-02 — 검수 AI 의존성 결정 → openai(Responses API)·zod(Structured Outputs)만 추가, DB·RAG 프레임워크는 쓰지 않음
- 2026-12-02 — 기획서에 개인정보 포함 → docs/기획서.pdf와 docs/*.pdf를 .gitignore에 추가(실제 파일명이 달라도 제외되도록)
- 2026-12-02 — 템플릿 .gitignore의 `.env*` 규칙이 .env.example까지 막음 → `!.env.example` 예외 추가, .env.local·.env.local.txt는 명시적으로 제외
- 2026-12-02 — API 키 브라우저 노출 방지 → lib/env.ts에 `server-only` 적용, 모델 ID는 환경 변수로만 읽음
- 2026-12-02 — 템플릿의 Google Fonts(Geist)는 빌드 때 외부 요청이 필요하고 한글을 지원하지 않음 → 시스템 한글 글꼴(맑은 고딕 등)로 교체
- 2026-12-02 — 1단계 확인 → npm run build·npm run lint 통과, localhost:3000에서 기본 화면(업종 선택·입력창) 표시 확인
- 2026-12-02 — 키 파일이 .env.local.txt로 저장돼 Next.js가 읽지 못함 → 사용자 승인 후 .env.local로 이름 변경
- 2026-12-02 — 저장소 연결 → git 초기화 후 .env.local·docs PDF 제외 확인, 첫 커밋을 github.com/takeyou-bing/presscheck(main)에 푸시
- 2026-12-02 — 예시·예외 문장의 출처 추적 필요 → bad_examples·good_examples·exceptions를 {text, source_id} 객체로 정의, 작성자 설명용 예시는 source_id를 null로 둠
- 2026-12-02 — 기준표 초안 작성(공통 10·식품 9·화장품 8·의료제약 10, 출처 19) → 세부 항·호, checked_at, 출처 url·last_checked는 "TODO-확인"으로 남김(사람이 원문 대조 후 채움). 출처가 확실하지 않은 규정은 넣지 않음
- 2026-12-02 — 기준표 검증 자동화 → scripts/validate-criteria.ts(npm run validate): 스키마, id 중복, source_id 연결, source_type 일치 검사, TODO 개수 출력. 일부러 틀린 파일로 오류 검출 확인
- 2026-12-02 — 기준표 원문 확인을 사람이 해야 함 → docs/criteria-review-guide.md에 Claude Code 대화·앱 브라우저 중심 절차 정리, scripts/list-todos.ts(npm run todo)로 TODO 위치를 항목 단위로 출력
- 2026-12-02 — COMMON-01 원문 대조(표시광고법 제3조, 시행령 제3조, law.go.kr) → legal_basis를 제3조 제1항 제1호 / 시행령 제3조 제1항으로 확정, 원문에 없는 '수사적 표현' 예외 삭제, checked_at 기록(사용자 승인)
- 2026-12-02 — COMMON-02~04 원문 대조(표시광고법 제3조 제1항 제2~4호, 시행령 제3조 제2~4항) → legal_basis 확정, COMMON-03 출처를 법률로 변경·rule을 '우량하거나 유리'로 수정, COMMON-04 rule을 원문의 두 유형(근거 없는 비방·불리한 사실만 비방)으로 수정(사용자 승인)
