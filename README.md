# PressCheck (프레스체크)

보도자료 광고 규제 검수·코칭 웹앱입니다.

홍보 전담 인력이 없는 회사의 담당자를 위한 도구입니다. 업종(식품·건강기능식품, 화장품, 의료·제약)을 고르고 보도자료를 붙여 넣으면, 업종별 검수 기준표를 근거로 위반 소지가 있는 표현을 찾아 다음을 보여 줍니다.

- **이유**와 **법적 근거**
- **위험도**: 높음 / 중간 / 확인 권장
- **수정안**: 근거 자료가 있을 때와 없을 때를 나눠 제시하며, 위반 소지를 없애고 원래 뜻을 살린 문구입니다.
- **수정 초안**: 수정안을 반영해 배포 직전까지 다듬은 글입니다.

> 프레스체크는 법률 자문이 아닌 **점검 보조 도구**입니다. 발견되지 않았다고 적법한 것은 아니며, 의료광고 사전 심의 같은 법정 절차를 대신하지 않습니다.

## 주요 기능

- **문맥 판단:** 금지어 검사와 AI 문맥 판단을 함께 써서, 금지어가 없어도 효능을 암시하는 표현을 찾습니다.
- **원문 표시:** 지적한 구절을 원문에 표시하고, 지적 카드와 서로 오갈 수 있습니다.
- **근거 여부에 따른 두 안:** "장까지 살아서", "무첨가"처럼 사실 여부에 따라 판단이 갈리는 표현에는 "근거 자료가 없으면 / 있으면" 두 안과 필요한 근거를 함께 보여 줍니다.
- **배포 전 확인 사항:** 광고 사전 심의, 부작용 안내처럼 특정 문장이 아니라 보도자료 전체에 대한 확인 사항을 따로 보여 줍니다.
- **수정 초안:** AI를 다시 부르지 않고 코드로 만듭니다. 원하면 "문장 다듬기"로 연결만 AI가 다듬고, 그 결과를 코드로 검증합니다.
- **시행 예정 규제 안내:** 곧 시행되는 규제를 안내합니다(`data/upcoming.json`).

## 구조

```
POST /api/review  { industry, text (최대 5,000자) }
  ① lib/rules.ts     금지어 검사 → 후보                             (AI 없음)
  ② lib/review.ts    AI 검수 1회: 규칙 + 업종·공통 기준표 + 후보 + 보도자료
                     → findings(구절 지적), checks(문서 전체 확인 사항), summary
  ③ lib/verify.ts    코드 사후 검증                                  (AI 없음)
                     - 기준 id가 그 업종 기준표에 있는지, 인용이 원문에 실제로 있는지
                     - 겹치는 지적 합치기, 법적 근거는 AI 출력이 아닌 기준표에서 채움
                     - 근거가 있어도 쓸 수 없는 기준은 "근거가 있으면" 안을 지움
  ④ lib/revise.ts    수정 초안 생성 (뒤에서부터 치환)                 (AI 없음)

POST /api/polish  { industry, draft, check_items }   ← 사용자가 "문장 다듬기"를 누를 때만
  lib/polish.ts → lib/polish-check.ts가 금지어·새 숫자·따옴표 안 문구·자리표시자·길이를 검사해
  하나라도 걸리면 다듬은 글을 버리고 기존 초안을 쓰게 함
```

| 폴더 | 내용 |
|---|---|
| `app/` | 화면(`page.tsx`, `_components/`)과 API 라우트(`api/review`, `api/polish`) |
| `lib/` | 서버 로직, 프롬프트(`review-prompt.ts`, `polish-prompt.ts`), 단위 테스트(`*.test.ts`) |
| `data/criteria/` | 업종별 검수 기준표: `common`(표시광고법 등 공통), `food`, `cosmetics`, `medical` |
| `data/sources.json` | 기준표가 인용하는 법령·고시·가이드라인 출처 |
| `data/upcoming.json` | 시행 예정 규제 |
| `data/examples/` | 화면의 "예시 불러오기"용 가상 보도자료 |
| `eval/` | 평가셋(`cases/`), 결과(`results/`), 토큰 단가(`pricing.json`) |
| `scripts/` | 기준표 검사, TODO 목록, 샘플 검수, 평가 스크립트 |
| `docs/` | 기준표 원문 확인 가이드, 검증 의뢰서 |

- **기술 스택**
  - Next.js 16 (App Router, Cache Components), TypeScript, Tailwind CSS v4, zod v4
  - OpenAI 공식 SDK의 Responses API + Structured Outputs
  - 데이터베이스와 RAG 프레임워크는 쓰지 않고, 기준표 전체를 프롬프트에 넣습니다. 업종별로 같은 앞부분은 프롬프트 캐싱을 받습니다.

### 개인정보와 보안

- **입력 보도자료:** 저장하지 않습니다.
  - OpenAI 요청에는 `store: false`를 씁니다.
  - 오류 로그에는 경로, 업종, 글자 수, 오류 종류만 남깁니다.
- **API 키:** 서버 코드(`lib/env.ts`, `server-only`)에서만 읽습니다. `NEXT_PUBLIC_` 접두사를 쓰지 않아 브라우저 번들에 들어가지 않습니다.
- **모델 ID:** 환경 변수로만 지정하고 코드에 쓰지 않습니다.
- **프롬프트 인젝션:** 보도자료는 `<press_release>` 태그 안의 데이터로만 다루라고 지시합니다. AI 결과의 기준 id와 인용은 코드로 다시 검증합니다.

## 환경 변수

`.env.example`을 `.env.local`로 복사해 값을 채웁니다. `.env.local`은 커밋하지 않습니다.

| 이름 | 필수 | 설명 |
|---|---|---|
| `OPENAI_API_KEY` | 필수 | OpenAI API 키. 서버에서만 사용 |
| `OPENAI_MODEL_REVIEW` | 필수 | 검수(`/api/review`)에 쓸 모델 ID |
| `OPENAI_MODEL_SUMMARY` | 필수 | 문장 다듬기(`/api/polish`)에 쓸 모델 ID |
| `OPENAI_REASONING_EFFORT` | 선택 | 추론 강도 (`none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max` 중 모델이 지원하는 값). 비우면 모델 기본값 |
| `LAW_API_OC` | 선택 | 국가법령정보 공동활용 API 인증값. 기준표 원문 확인용이며 앱 실행에는 쓰지 않음 |

- 모델 ID는 Structured Outputs를 지원하는 최신 OpenAI 모델을 넣으세요.
- 필수 값이 비어 있으면 API가 500과 "서버 설정에 문제가 있어…" 안내를 돌려줍니다.

## 로컬 실행

Node.js 20.9 이상이 필요합니다(개발은 Node 26에서 했습니다).

```bash
npm install
cp .env.example .env.local    # 값 채우기
npm run dev                   # http://localhost:3000
```

| 명령 | 내용 |
|---|---|
| `npm run dev` | 개발 서버 |
| `npm run build` / `npm start` | 프로덕션 빌드와 실행 |
| `npm run lint` | ESLint |
| `npx tsc --noEmit` | 타입 검사 |
| `npm test` | 단위 테스트 (규칙 검사, 사후 검증, 수정 초안, 프롬프트, 다듬기 검증) |
| `npm run validate` | 기준표·출처·시행 예정 규제·평가셋·예시의 형식과 id 연결 검사 |
| `npm run todo` | 기준표에 남은 `TODO-확인` 위치 |
| `npm run review:sample` | 평가셋 일부를 실제 API로 검수해 출력 (API 호출 발생) |
| `npm run check:laws` | 기준표 출처 법령·고시의 개정 여부 확인 (국가법령정보 API, 아래 "법령·고시 개정 확인") |
| `npm run guideline:reminder` | `watch`가 `manual`인 가이드라인의 확인 알림 본문 출력 (아래 "가이드라인 확인 알림") |

## 기준표 수정 방법

기준표(`data/criteria/*.json`)는 검수의 유일한 근거입니다. AI는 여기에 있는 항목으로만 판단하고, 결과 화면의 법적 근거도 여기서 가져옵니다.

> **원칙:** 기준표 내용은 사람이 법령·고시·가이드라인 원문과 대조해 확인한 뒤에만 바꿉니다. 자세한 절차는 [docs/criteria-review-guide.md](docs/criteria-review-guide.md)를 보세요.

1. 해당 업종 파일에서 항목을 고치거나 추가합니다.

   | 필드 | 설명 |
   |---|---|
   | `id` | `FOOD-10`처럼 업종 접두사 + 번호. 한 번 쓴 id는 바꾸지 않음 |
   | `category`, `rule` | 항목 이름과 판단 기준 (AI 프롬프트에 그대로 들어감) |
   | `legal_basis`, `source_id`, `source_type` | 법적 근거, `data/sources.json`의 출처 id, 출처 종류(`law`·`notice`·`guideline`) |
   | `risk` | `high` / `medium` / `review` |
   | `patterns` | 금지어 검사용 단어 (후보만 찾음, 최종 판단은 AI + 문맥) |
   | `bad_examples`, `good_examples`, `exceptions` | 위반 예, 괜찮은 예, 예외. 각 `{ "text", "source_id" }` |
   | `checked_at` | 원문과 대조한 날짜 |

2. 새 출처를 인용하면 `data/sources.json`에 먼저 추가합니다.
3. 아래 명령을 실행합니다.
   - `npm run validate`: 스키마, id 중복, `source_id` 연결, 평가셋 정답의 기준 id를 검사합니다.
   - `npm test`: 단위 테스트를 돌립니다.
4. 다음 경우에는 다른 파일도 함께 확인합니다.
   - **근거가 있어도 쓸 수 없는 표현을 다루는 기준(질병 치료, 치료경험담, 비방 등)을 추가했다면:** `lib/verify.ts`의 `NO_SUBSTANTIATION` 목록에도 넣습니다.
   - **기준 id를 지우거나 바꿨다면:** 평가셋(`eval/cases`)과 예시(`data/examples`)의 정답도 고칩니다. `npm run validate`가 알려 줍니다.
5. 기준표가 바뀌면 프롬프트 앞부분이 달라지므로, 평가를 다시 돌려 결과를 비교합니다(아래 "평가 방법").

## 법령·고시 개정 확인

`data/sources.json`에서 `watch`가 `api`인 법령(`law`)과 고시(`notice`, 행정규칙)를 [국가법령정보 공동활용 Open API](https://open.law.go.kr/LSO/openApi/guideList.do)로 조회합니다. 최신 공포일(발령일), 시행일, 일련번호, ID를 저장된 값(`api_latest`)과 비교해 바뀐 것을 보여 줍니다.

- 인증값: `.env.local`의 `LAW_API_OC`. 출력에는 나오지 않습니다.
- 사용 API: 현행법령(공포일) 목록 조회 `lawSearch.do?target=law`, 행정규칙 목록 조회 `lawSearch.do?target=admrul`

```bash
npm run check:laws                  # 확인 모드(기본, --dry-run과 같음): 조회·비교만, 파일은 그대로
npm run check:laws -- --init        # law_id가 빈 항목을 이름으로 검색해 채울 값을 보여 줌
npm run check:laws -- --init --apply  # law_id와 api_latest를 sources.json에 저장
npm run check:laws -- --apply       # 조회 결과(api_latest)를 저장
npm run check:laws -- --mock        # 가짜 개정 데이터로 흐름 확인 (네트워크·인증값 불필요, 파일 안 고침)
npm run check:laws -- --mock --ai --report=report.md  # 가짜 개정으로 AI 초안·PR 본문까지 확인 (OpenAI 호출 1회)
npm run check:laws -- --only=law-medical-service-act,notice-ftc-endorsement
```

- **개정 감지:** 일련번호나 공포(발령)일이 바뀌면 개정으로 보고, 그 출처를 쓰는 기준 항목 id를 함께 보여 줍니다.
  - 기준표는 원문을 확인한 뒤 사람이 고칩니다.
  - 시행일이 오늘 이후면 `data/upcoming.json`에 추가할지 검토하라고 알려 줍니다.
- **값을 저장할 때:** `--apply`는 `law_id`와 `api_latest`만 고칩니다. `last_checked`는 사람이 원문을 확인한 날이라 바꾸지 않습니다.
- **확인 실패:** 실패한 항목이 있으면 종료 코드 1로 끝납니다.
  - 이름이 조금 다른 항목이 검색되면 `name`을 공식 명칭으로 고치라고 안내합니다.
  - 고시가 검색되지 않으면 `watch`를 `manual`로 바꾸자고 제안합니다.
- **AI 초안(`--ai`):** 개정이 감지되면 저장해 둔 이전 일련번호와 새 일련번호로 본문(`lawService.do`)을 받아 바뀐 조문(신설·삭제 포함)을 찾습니다.
  - 바뀐 조문과 그 출처를 쓰는 기준 항목을 `OPENAI_MODEL_SUMMARY` 모델에 주고 Structured Outputs로 바뀐 내용 요약, 영향받는 기준 id, 기준표 수정 초안(`rule`·`legal_basis`)을 받습니다.
  - AI가 낸 기준 id는 코드로 검증합니다. 그 출처를 쓰지 않는 항목, 빈 문장, 지금과 같은 문장은 뺍니다.
  - `--apply`와 함께 쓰면 초안을 `data/criteria`에 씁니다. 파일 서식을 지키려고 해당 문자열만 바꾸고 `checked_at`은 그대로 둡니다. 로컬에서는 쓰지 말고, 아래 자동화가 만든 PR에서 사람이 확인하도록 합니다.
- **보고서(`--report=파일`):** 요약, 바뀐 조문, 영향 기준, 수정 초안, 법령 원문 링크, 검토 체크리스트를 담은 마크다운을 씁니다. PR 본문으로 쓰입니다.

### 개정 확인 자동화 (GitHub Actions)

`.github/workflows/check-laws.yml`이 매일 00:00 UTC(한국 09:00)에 실행됩니다. Actions 탭에서 **Run workflow**로 수동 실행할 수도 있습니다.

1. `npm run check:laws -- --apply --ai --report=…`를 실행합니다.
2. `data/sources.json`이나 기준표가 바뀌었으면 `npm run validate`를 통과한 뒤 새 브랜치 `law-update/<서명>`에 커밋하고 `main`으로 가는 PR을 엽니다. `main`은 직접 바꾸지 않습니다.
   - PR 본문은 위 보고서(요약, 영향 기준, 수정 초안, 법령 원문 링크)입니다.
   - 같은 개정으로 만든 브랜치가 이미 있으면 PR을 다시 열지 않습니다.
3. 확인 실패가 있으면 PR은 열되 작업은 실패로 표시됩니다.

수동 실행 때 **mock**을 체크하면 가짜 개정 데이터로 실행합니다. AI 초안까지 만들고 `[MOCK]` 제목의 draft PR을 엽니다. 확인용이므로 병합하지 말고 닫으세요.

저장소 설정 (한 번만)

| 위치 | 이름 | 값 |
|---|---|---|
| Settings → Secrets and variables → Actions → **Secrets** | `OPENAI_API_KEY` | OpenAI API 키 |
| 〃 **Secrets** | `LAW_API_OC` | 국가법령정보 공동활용 인증값 |
| 〃 **Variables** | `OPENAI_MODEL_SUMMARY` | 요약에 쓸 모델 ID (`.env.local`과 같게) |
| 〃 **Variables** (선택) | `OPENAI_REASONING_EFFORT` | 추론 강도 |
| Settings → Actions → General → Workflow permissions | | **Allow GitHub Actions to create and approve pull requests** 체크 |

- 워크플로 권한은 `contents: write`, `pull-requests: write`입니다.
- 국가법령정보 공동활용 신청 때 서버 IP·도메인을 등록합니다. GitHub 러너의 IP는 매번 바뀌므로, Actions에서만 확인 실패(JSON이 아닌 응답)가 나면 공동활용 신청 정보의 IP 설정을 확인하세요.

PR을 받은 뒤

1. PR 본문의 원문 링크에서 개정 전후 조문과 부칙(시행일)을 확인합니다.
2. 기준표 수정 초안이 원문과 맞는지 확인하고, 필요하면 그 브랜치에서 고칩니다.
3. 확인한 기준 항목의 `checked_at`과 해당 출처의 `last_checked`를 확인한 날짜로 고칩니다.
4. 시행일이 미래면 `data/upcoming.json`도 검토합니다.
5. 체크리스트를 다 채우면 병합합니다.

## 가이드라인 확인 알림

가이드라인(`watch: "manual"`)은 API로 개정을 감시할 수 없습니다. `.github/workflows/guideline-reminder.yml`이 매월 1일 00:00 UTC(한국 09:00)에 **"가이드라인 확인 필요 (YYYY-MM)"** 이슈를 엽니다. Actions 탭에서 수동 실행할 수도 있습니다.

- 이슈에는 각 가이드라인의 이름, 링크, 마지막 확인일(`last_checked`)이 들어갑니다.
- 권한은 `issues: write`입니다.
- 같은 제목의 열린 이슈가 있으면 새로 열지 않습니다.
- 본문은 `npm run guideline:reminder`로 로컬에서도 볼 수 있습니다.

### 확인한 뒤 `last_checked` 고치기

1. 이슈의 링크에서 새 판(개정판·개정 안내)이 나왔는지 확인합니다.
2. **바뀐 것이 없으면:** `data/sources.json`에서 그 출처의 `last_checked`만 확인한 날짜로 고칩니다.

   ```json
   {
     "source_id": "guideline-mfds-cosmetics-ad",
     "watch": "manual",
     "last_checked": "2027-01-02"
   }
   ```

3. **새 판이 나왔으면:**
   - `name`과 `url`을 새 판으로 고칩니다.
   - 그 출처를 쓰는 기준 항목을 원문과 대조해 고칩니다. 예시·예외의 `source_id`로 찾을 수 있습니다.
   - 고친 항목의 `checked_at`과 출처의 `last_checked`를 확인한 날짜로 고칩니다.
4. `npm run validate`로 확인합니다.
5. 커밋하거나 PR로 올리고 이슈를 닫습니다.

## 평가 방법

평가셋(`eval/cases/*.json`, 가상 보도자료 10건)으로 두 방식을 비교합니다.

- **A:** 기준표 없이 "규제 위반 소지가 있는 표현을 찾아라"만 지시합니다(같은 모델).
- **B:** 프레스체크 전체 과정입니다(금지어 검사 → 기준표 + AI → 코드 검증).

```bash
npm run eval                              # 예상 API 호출 수만 표시 (호출 없음)
npm run eval -- --yes                     # 실제 호출, A와 B 모두
npm run eval -- --yes --effort=low,medium # B를 추론 강도별로 비교
npm run eval -- --yes --methods=B --cases=EVAL-MED-01,EVAL-MED-02
```

- **결과:** 표로 출력하고 `eval/results/<날짜>.json`에 저장합니다.
- **지표**
  - 탐지율: 정답 구절을 찾은 비율
  - 오탐: 정답에 없는 지적
  - 정상 문장 지적: 각 사례의 `clean_phrases`를 지적한 건수
  - 사후 검증으로 뺀 결과 수, 평균 응답 시간, 토큰 수
- **비용:** 토큰 단가를 `eval/pricing.json`에 넣으면 사례당 비용도 계산합니다. 지금은 비어 있습니다.
- 평가셋 사례마다 정답 구절(`expected`)과 문제없는 문장(`clean_phrases`)이 있습니다. 사례를 추가하면 `npm run validate`로 형식을 검사합니다.
- `eval/results/2026-12-03.json`은 출력 스키마에 if_substantiated와 checks가 추가되기 전 결과라 지금 버전과 조건이 다릅니다.

## 배포 절차 (Vercel)

1. 배포 전에 로컬에서 확인합니다.
   ```bash
   npm run lint && npx tsc --noEmit && npm test && npm run validate && npm run build
   ```
2. GitHub 저장소를 Vercel에 연결합니다. Framework Preset은 Next.js이고, 빌드 명령과 출력 폴더는 기본값을 씁니다.
3. **Settings → Environment Variables**에 다음을 넣습니다.
   - `OPENAI_API_KEY`, `OPENAI_MODEL_REVIEW`, `OPENAI_MODEL_SUMMARY`: 필수
   - `OPENAI_REASONING_EFFORT`: 선택
   - 적용 환경: Production. 미리보기 배포에서도 검수하려면 Preview에도 넣습니다.
   - `NEXT_PUBLIC_` 접두사를 붙이지 않습니다.
   - `LAW_API_OC`는 앱에서 쓰지 않으므로 넣지 않아도 됩니다.
4. 배포한 뒤 확인합니다.
   - 화면에서 업종별 예시를 불러와 검수합니다(보통 20~30초, 지적이 많은 긴 글은 1분 이상).
   - "문장 다듬기"가 동작하는지 봅니다.
   - Vercel 로그에 보도자료 본문이 남지 않는지 봅니다. 오류 로그에는 `route`, `kind`, `industry`, `length`만 있어야 합니다.
5. 운영할 때 참고할 점
   - API 라우트의 `maxDuration`은 150초입니다(Vercel Hobby도 최대 300초까지 가능). AI 호출은 130초에서 끊고 재시도하지 않아, 늦으면 504와 안내 문구를 돌려줍니다.
   - 응답 시간은 출력량에 비례합니다. 위반이 많은 3,400자 보도자료(지적 20건)는 약 70초 걸렸습니다.
   - 인증과 요청 수 제한이 없습니다. 공개 배포 시 API 비용이 늘 수 있으니, OpenAI 대시보드에서 사용 한도를 걸어 두세요.
   - 키를 바꾸면 Vercel 환경 변수를 수정한 뒤 다시 배포합니다.
