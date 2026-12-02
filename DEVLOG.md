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
