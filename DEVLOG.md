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
- 2026-12-03 — COMMON-05·09 원문 대조(지정고시 제2019-11호 Ⅲ.14.나·Ⅲ.2, Ⅲ.3.나·라) → legal_basis 확정, rule을 고시 문구로 수정(05에서 고시에 없는 '조사 기관 명시' 요건 삭제), 고시 예시·예외를 출처와 함께 추가, sources.json 지정고시 url·last_checked 기록(사용자 승인)
- 2026-12-03 — COMMON-06 원문 대조(표시광고법 제5조 제1항, 시행령 제4조, 실증 운영 고시 제2026-15호 Ⅲ·Ⅴ) → legal_basis 확정, rule에서 고시에 없는 '시험 조건·출처 명시' 요건 삭제, 고시 예시·예외 추가, sources.json 고시 이름 오류 수정(정식명: 표시ㆍ광고 내용의 실증에 관한 운영 고시)·url·last_checked 기록(사용자 승인)
- 2026-12-03 — COMMON-07 원문 대조(추천ㆍ보증 심사지침, 공정위예규 제499호 Ⅳ·Ⅴ.1~4·Ⅴ.6) → legal_basis 확정, rule에 전문가·단체 추천 요건과 이해관계 공개 방법 반영, 지침 예시·예외 추가, 출처 없는 기존 예외 삭제, sources.json url·last_checked 기록(사용자 승인)
- 2026-12-03 — COMMON-08 원문 대조(환경 관련 표시·광고 심사지침, 공정위예규 제442호 Ⅳ.1·Ⅴ.2~4) → legal_basis 확정, rule에 포괄적 표현·전과정·의무 준수·인증마크 기준 반영, 지침 예시 8개·예외 3개 추가, 출처 없는 기존 예외 교체, sources.json url·last_checked 기록(사용자 승인)
- 2026-12-03 — COMMON-10이 법 제4조·중요정보 고시(제2025-9호)와 맞지 않음(고시는 일반 누락 금지가 아니라 분야·업종별 필수 항목 목록) → COMMON-10을 고시된 중요정보(유전자변형물질, 건강기능식품·특수용도식품) 누락으로 재정의, 일반 누락 예시는 COMMON-02로 이동, 고시 예외 2개 추가, sources.json url·last_checked 기록(사용자 승인). 공통 기준표 10개 항목 확인 완료
- 2026-12-03 — FOOD 법률 조문 대조(식품표시광고법 제8조·제10조, 법률 제21707호, 2026. 11. 27. 시행) → FOOD-01·02·03·04·07·08 legal_basis를 제8조제1항 각 호·제10조로 확정, 신설 제8조제1항제11호(AI 생성 가상 전문가 추천 광고 금지)를 FOOD-05 근거·나쁜 예시에 추가(사용자 승인). checked_at은 시행령 별표·고시 확인 후 기록
- 2026-12-03 — FOOD-05·06 원문 대조(식품표시광고법 시행령 [별표 1] 제5호라목·다목, 대통령령 제35734호) → legal_basis 확정, FOOD-05 rule에서 원문에 없는 '의료기관' 삭제·치과의사·수의사·한약사·대학교수 추가, 연구·개발 참여 사실 예외(제5호라목 단서) 반영, FOOD-06 rule을 감사장·체험기·'한방'·'특수제법' 등 현혹 표현 전반으로 확대, sources.json 법률·시행령 url·last_checked 기록(사용자 승인). 별표 1은 이미지 뷰어라 thumbnailxml 텍스트 좌표로 복원해 읽음
- 2026-12-03 — FOOD-01·02·03·04·07·09 원문 대조(식품표시광고법 시행령 [별표 1] 제1~5·7호) → legal_basis를 별표 호·목까지 확정하고 source_id를 시행령으로 변경, 원문보다 넓던 예외(FOOD-01 질병정보 문맥 판단, FOOD-09 허용 물질 미사용) 교체, FOOD-03 예외를 단서 가~라목으로 교체, FOOD-04 가르시니아 예시 삭제, FOOD-07 근거에서 추정으로 넣은 내용 기준 고시 삭제(사용자 승인). FOOD-09는 고시 목록 확인 전이라 checked_at 보류
