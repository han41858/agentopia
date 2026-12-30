# 개발과 배포

[로컬 실행 방법](../README.md#시작하기)에 따라 개발 서버를 시작합니다. Vite와 Vercel은 같은 읽기 전용 API 핸들러를 사용합니다. 실데이터를 조회하는 환경에서는 `api.github.com`에 접근할 수 있어야 합니다. GitHub 조회 코드는 요청을 분기하는 `server/github.ts`와 기능별 `server/github-*.ts`로 나뉩니다.

| 작업                           | 위치                                                                                                                 |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| GitHub 요청과 캐시             | [server/github.ts](../server/github.ts)                                                                              |
| GitHub 기록에서 작업 상태 판정 | [server/model.ts](../server/model.ts) ([state-record.ts](../server/state-record.ts), [forge.ts](../server/forge.ts)) |
| API 진입점                     | [api/github.ts](../api/github.ts)                                                                                    |
| 앱 진입점과 전체 상태          | [src/main.tsx](../src/main.tsx)                                                                                      |
| 왕국 지도                      | [src/kingdom-region.tsx](../src/kingdom-region.tsx)                                                                  |
| 상세 팝업                      | [src/detail-dialogs.tsx](../src/detail-dialogs.tsx)                                                                  |
| 자동 갱신                      | [src/use-region-refresh.ts](../src/use-region-refresh.ts)                                                            |
| SVG 원본과 화면 연결           | [SVG 도감](assets.md)                                                                                                |
| 화면 테스트와 고정 응답        | [e2e/](../e2e)                                                                                                       |

## 검증

```bash
npm test
npm run build
npm run format:check
node .github/scripts/verify-query-fixture.mjs after
```

### 화면 테스트

```bash
npx playwright install chromium # 처음 한 번
npm run test:ui
```

[e2e/](../e2e)의 테스트는 빌드 결과물을 Chromium에서 열어 왕국 표시, 상세 창, 저장소·토큰·표시 모드 설정, 예외 상태, 화면 폭별 배치, 갱신 요청 수를 확인합니다. GitHub 요청은 모두 [e2e/fixtures.ts](../e2e/fixtures.ts)의 고정 응답으로 대체하므로 토큰이나 네트워크 없이 실행됩니다. 응답 구조를 바꾸면 고정 응답이 `npm run build`의 타입 검사에 걸립니다.

화면에 새 동작을 추가하면 해당 흐름의 테스트를 함께 추가합니다. 요청이 없어야 함을 확인할 때는 뒤이은 요청이 도착한 다음에 요청 기록을 비교합니다.

`main` 대상 PR과 푸시에서는 [CI](../.github/workflows/ci.yml)의 **UI 테스트** 작업이 [변경 경로](../.github/scripts/ui_test_scope.py)를 보고, 화면에 영향을 주는 파일(`src/`, `server/`, `api/`, `assets/`, `e2e/`, 빌드 설정)이 바뀐 경우에만 브라우저 테스트를 실행합니다. 그 밖의 변경에서는 테스트 단계를 건너뛰고 성공으로 끝납니다. 테스트 후에는 Playwright JSON 결과(`test-results/results.json`)에서 테스트마다 이름, 단언과 기대값·실제값, 파일·줄 번호, `testInfo.attach`로 남긴 JSON 측정 첨부를 담은 주석을 [만듭니다](../.github/scripts/ai-development/ui-report.mjs). 재시도에서도 실패한 테스트는 오류 주석, 재시도에서 통과한 flaky 테스트는 경고 주석으로 남기며 각각 최대 10건입니다. 수동 CI 보완에서는 공통 엔진이 실패한 Job·Step과 해당 로그에서 정제한 근거를 사용합니다. 첨부는 테스트당 두 개, 각 250자까지 싣고, 너무 크거나 JSON이 아닌 첨부는 생략 사유만 남깁니다. **테스트 및 빌드**와 같은 워크플로이므로 공통 엔진은 두 작업이 모두 통과한 뒤에 머지합니다.

CI(`CI` 환경 변수가 있는 실행)에서는 [Playwright 설정](../playwright.config.ts)에 따라 실패한 테스트를 한 번 재시도합니다. 재시도에서 통과한 테스트는 flaky로 기록되고 **UI 테스트**는 성공으로 끝나므로, 공통 엔진도 이를 실패로 보지 않습니다. flaky 테스트는 작업 요약과 Playwright 주석에 표시되며, 첫 실행의 오류와 trace는 `ui-test-results` 결과물로 7일간 보관됩니다. 재시도에서도 실패하면 기존처럼 작업이 실패하고 같은 결과물을 남깁니다. 로컬 실행(`npm run test:ui`)은 바뀌지 않아 재시도 없이 한 번만 실행하므로, 간헐적인 실패도 그대로 드러납니다. 불안정한 테스트는 `npx playwright test --repeat-each 20 <파일>`처럼 반복 실행해 확인합니다.

## Vercel 배포

GitHub 저장소를 Vercel에 연결하고 Node.js 24 기반 Vite 프로젝트로 배포합니다. 빌드 명령과 출력 경로는 [vercel.json](../vercel.json)에 있습니다. 별도 DB는 필요하지 않습니다.

Vercel Git 연동은 `main`에 머지할 때마다 해당 커밋을 프로덕션으로 자동 배포합니다. 이 Git 연동 배포에는 GitHub Actions 시크릿이 필요하지 않습니다. 같은 저장소의 다른 브랜치는 열린 PR에 `preview` 라벨이 있거나, GitHub가 그 PR로 종료될 것으로 연결한 같은 저장소 이슈에 `preview` 라벨이 있을 때 [프리뷰 워크플로](../.github/workflows/vercel-preview.yml)가 배포합니다. PR 생성 후 라벨을 추가하거나 새 커밋을 푸시해도 적용됩니다. 라벨을 제거하면 이후 커밋은 다시 현재 라벨을 기준으로 판정합니다. 기존 배포는 유지됩니다.

작업 브랜치의 라벨 배포는 Actions에서 Vercel API를 호출합니다. **Settings → Environments → vercel-preview**에서 배포를 허용할 브랜치로 `main`을 지정하고 Agentopia에 배포할 수 있는 팀 토큰을 환경 시크릿 `VERCEL_TOKEN`으로 등록합니다. 같은 토큰을 저장소 시크릿에도 등록했다면 환경으로 이전한 뒤 저장소에서 제거합니다. PR 이벤트는 권한이 없는 요청 워크플로만 실행합니다. 요청이 성공하면 기본 브랜치의 배포 워크플로가 GitHub API로 열린 PR, 현재 라벨과 커밋을 확인한 뒤 Vercel에 빌드를 요청합니다. 이슈의 프리뷰 라벨은 기본 브랜치의 배포 워크플로를 직접 실행합니다. PR 검사 목록의 **Vercel Preview URL → Details**에서 해당 커밋의 프리뷰를 열 수 있습니다. 이 검사의 성공은 URL 발급을 의미합니다. 빌드 완료 여부는 Vercel에서 확인합니다. 시크릿을 읽지 못하면 배포 실행 요약에 환경 이름과 시크릿 이름을 표시합니다.

Vercel의 프로젝트·팀 식별자는 [`.github/vercel-project.json`](../.github/vercel-project.json) 한 곳에서 관리하며, 프리뷰 배포 스크립트는 이 파일에서 값을 읽습니다. 값이 없거나 비어 있으면 기본값으로 대체하지 않고 실행을 실패로 끝냅니다. Job 조건은 파일을 읽을 수 없으므로 [릴리스 워크플로](../.github/workflows/production-release.yml)의 조건에는 프로젝트 식별자를 한 번 더 적고, 두 값의 일치를 테스트로 검사합니다.

저장소의 [main 룰셋](../.github/rulesets/main.json)을 적용하면 `main` 대상 PR은 CI의 **테스트 및 빌드**와 **UI 테스트**를 통과해야 머지할 수 있습니다. 작업 및 PR 작성 규칙은 [개발 지침](../AGENTS.md)을 따릅니다.

### 공통 엔진용 프리뷰 결과

Vercel에서 발급한 고유 배포 URL을 사용합니다. API로 설정된 프로젝트 ID, PR의 커밋 SHA, 프리뷰 배포와 준비 상태를 대조한 뒤 PR의 현재 HEAD와 프리뷰 요청을 다시 확인합니다. 조건을 충족하면 해당 SHA에 `agentopia-preview` GitHub Deployment와 `Vercel Preview URL` 상태를 기록합니다. Deployment의 성공 상태는 게시 실행 URL을 포함하고, 같은 실행이 PR·HEAD·프로젝트·배포·상태를 묶은 검증 Artifact를 게시합니다. 재사용에는 해당 실행의 성공 상태와 만료되지 않은 일치 Artifact가 필요합니다. 근거가 사라지면 Vercel API 확인 후 새 상태와 Artifact를 발행합니다. 빌드 대기는 실패로 기록하지 않으며 Vercel 성공 통지에서 현재 PR을 다시 확인합니다. 이전 커밋의 Deployment는 배포 기록으로 유지합니다.

검증 Artifact는 14일 동안 보존합니다. 한 실행이 여러 PR을 처리하다 실패하면 공통 엔진은 해당 실행의 검증 기록을 사용하지 않습니다. 원인을 해결한 뒤 검증 기록이 새 실행 시도 번호와 일치하도록 워크플로 전체를 재실행합니다.

이슈에 `preview` 라벨을 붙인 이벤트로 배포할 때는 요청자의 쓰기 권한을 확인합니다. PR 이벤트로 요청 워크플로가 끝나면 열린 PR과 현재 커밋 및 프리뷰 라벨을 확인합니다. 프리뷰 확인 후 이슈의 라벨을 제거해 머지 보류를 해제하는 사용자의 쓰기 권한은 공통 엔진이 확인합니다.

PR의 `preview` 라벨은 배포만 요청합니다. 자동 머지를 보류하려면 개발 이슈에 `preview` 또는 `ai:manual-merge`를 붙입니다. 운영 배포 작업은 프리뷰 결과를 사용하지 않습니다.

### 배포 버전 확인과 업데이트 안내

[vite.config.ts](../vite.config.ts)는 빌드마다 식별자를 만들어 번들에 넣고, 같은 값을 배포 결과물의 `/version.json`으로 내보냅니다. `package.json`의 버전은 사용하지 않습니다. 식별자는 `<종류>-<커밋 앞 12자>-<빌드 시각(UTC)>` 형식이며 종류는 빌드 환경의 `VERCEL_ENV`로 정합니다.

| 종류          | 조건                                                              | 식별자 예                                  |
| ------------- | ----------------------------------------------------------------- | ------------------------------------------ |
| `production`  | `VERCEL_ENV=production`                                           | `production-0123456789ab-20261217T030405Z` |
| `preview`     | `VERCEL_ENV=preview`                                              | `preview-0123456789ab-20261217T030405Z`    |
| `development` | `VERCEL_ENV`가 없거나 `development`(로컬·CI 빌드, 개발 서버 포함) | `development-20261217T030405Z`             |

- 커밋은 `VERCEL_GIT_COMMIT_SHA`에서 읽고, 값이 없으면 종류와 빌드 시각만으로 식별자를 만듭니다. 빌드 시각이 들어가므로 같은 커밋을 다시 빌드해도 식별자가 달라집니다. 그 밖의 `VERCEL_ENV` 값은 종류를 정할 수 없으므로 빌드가 실패합니다.
- 개발 서버는 `/version.json`에 실행 중인 서버의 식별자를 응답하고, `vite preview`는 빌드가 만든 파일을 그대로 제공합니다.
- 앱은 첫 실행, 다시 활성화될 때(탭이 다시 보이거나 창이 포커스를 얻을 때, 직전 확인에서 1분이 지난 경우), 화면이 보이는 동안 5분마다 `/version.json`을 `cache: 'no-store'`로 조회해 실행 중인 빌드의 식별자와 비교합니다. [vercel.json](../vercel.json)은 이 경로에 `Cache-Control: no-store`를 지정합니다. 이 조회는 GitHub 데이터 갱신과 별개이며 Service Worker를 사용하지 않습니다. 일반 브라우저 탭과 설치형 앱에 같은 방식으로 동작합니다.
- 식별자가 다르면 화면 왼쪽 아래의 Safe Area 안쪽에 “새 버전을 사용할 수 있습니다.”와 **업데이트**·**나중에**를 표시합니다. 선택하기 전에는 페이지를 다시 불러오지 않습니다. **업데이트**는 현재 주소 그대로 다시 불러오므로 주소의 왕국 목록·순서·표시 모드와 로컬 스토리지의 토큰·최근 저장소 이력이 유지됩니다. **나중에**를 선택한 버전은 로컬 스토리지(`agentopia.dismissed-app-version`)에 기억해 다시 안내하지 않고, 그와 다른 버전이 배포되면 다시 안내합니다.
- 팝업이 열려 있는 동안에는 안내가 팝업 뒤에 있어 조작할 수 없고 업데이트도 실행하지 않습니다. 저장하지 않은 선택이나 순서 변경은 팝업을 닫은 뒤에만 업데이트할 수 있습니다.
- 조회에 실패하거나 응답 형식이 다르면 안내 없이 현재 앱을 계속 사용하고 다음 확인 때 다시 조회합니다. 응답이 10초 안에 끝나지 않는 조회는 버리고 다음 확인을 이어갑니다.

화면 테스트는 로컬 빌드의 `development` 식별자와 가상의 메타데이터 응답으로 위 동작을 확인합니다. Vercel의 Preview·프로덕션 배포에서 `VERCEL_ENV`와 `VERCEL_GIT_COMMIT_SHA`가 전달되어 종류가 구분되는지는 실제 배포에서 확인하지 않았습니다.

## 프로덕션 릴리스 기록

기본 브랜치 `main`의 [릴리스 워크플로](../.github/workflows/production-release.yml)는 Vercel이 Agentopia의 `main` 프로덕션 배포 성공을 통지하면 실행됩니다. 배포한 커밋에 `prod-<전체 커밋 SHA>` 태그와 릴리스를 하나씩 만듭니다. 같은 커밋을 다시 배포하면 기존 태그와 릴리스를 사용하고, 같은 이름의 태그가 다른 커밋을 가리키면 덮어쓰지 않고 중단합니다.

GitHub Releases에는 이 워크플로가 발행한 최신 성공 릴리스 하나를 유지합니다. 새 릴리스 발행에 성공한 뒤 이전 자동 릴리스 항목과 그 태그를 함께 삭제합니다. 최신 여부는 발행이 끝난 시각이 아니라 워크플로 실행 번호로 판정합니다. 더 최신 실행의 릴리스가 이미 있으면 뒤늦게 끝난 실행은 태그와 릴리스를 만들지 않고 최신 릴리스와 태그를 그대로 둡니다. 정리 대상은 `github-actions[bot]`이 발행하고 실행 번호 표식이 있는 `prod-<전체 커밋 SHA>` 릴리스와 그 태그입니다. 프리뷰·실패 이벤트, 수동 릴리스, 릴리스가 없는 태그는 정리 대상에서 제외됩니다. 이전 프로덕션 배포의 커밋은 Vercel의 배포 기록에서 확인합니다.

워크플로의 표시 이름과 실행 제목은 한국어 중심으로 표시합니다. 파일명과 작업 ID, Ruleset의 필수 상태 검사 `Vercel`, 프리뷰 링크 확인용 상태 이름 `Vercel Preview URL`은 그대로 사용합니다. 프리뷰 배포는 현재 이름의 요청 워크플로만 받으며 저장소·커밋 및 라벨 조건을 적용합니다.

### 배포는 성공했는데 태그가 없을 때

1. GitHub Actions의 **프로덕션 릴리스** 실행 목록을 확인합니다. 실행이 없다면 Vercel 프로젝트의 **Settings → Git**에서 `repository_dispatch` 이벤트 전송을 확인합니다. 프로젝트 API에서 `gitProviderOptions.disableRepositoryDispatchEvents` 값이 `false`여야 합니다. GitHub 커밋에 표시되는 Vercel 성공 검사와 이 이벤트는 별도로 전달됩니다.
2. 실행이 있으면 작업의 실행 여부와 로그를 확인합니다. 워크플로는 Vercel 봇이 보낸 이 프로젝트의 `production` 환경, `main` 브랜치 성공 이벤트만 처리합니다. 발행 단계에서 실패한 실행은 원인을 해결한 뒤 다시 실행할 수 있습니다.
3. 이미 누락된 태그를 복구할 때는 Vercel에서 프로덕션 도메인이 연결된 성공 배포의 **전체 Git SHA**를 확인합니다. GitHub의 Tags에서 해당 태그가 없는지 확인한 뒤 그 SHA에 `prod-<전체 SHA>` 태그를 생성합니다. 이 복구는 Git 태그만 만들며, 자동 릴리스 발행 여부는 다음 프로덕션 성공 이벤트의 실행 기록에서 확인합니다. 릴리스가 없는 태그는 자동으로 정리되지 않으므로 다음 릴리스가 발행되면 직접 삭제합니다.

## 식별자로 쓰는 이름

아래 이름은 한글이어도 다른 워크플로, Ruleset, 스크립트, 관측 코드가 참조하는 식별자입니다. 표현을 다듬을 목적으로 바꾸지 않으며, 바꿀 때는 참조하는 곳과 이 목록을 같은 PR에서 함께 갱신합니다. [`test_identifier_names.py`](../.github/scripts/test_identifier_names.py)가 이 목록과 정하는 곳·참조하는 곳의 일치를 검사합니다.

| 종류              | 이름                          | 정하는 곳                                      | 참조하는 곳                            |
| ----------------- | ----------------------------- | ---------------------------------------------- | -------------------------------------- |
| workflow_run 대상 | `Vercel 프리뷰 요청`          | `.github/workflows/vercel-preview-request.yml` | `.github/workflows/vercel-preview.yml` |
| workflow_run 대상 | `CI`                          | `.github/workflows/ci.yml`                     | `.github/workflows/ai-reconcile.yml`   |
| workflow_run 대상 | `Vercel 프리뷰 배포`          | `.github/workflows/vercel-preview.yml`         | `.github/workflows/ai-reconcile.yml`   |
| workflow_run 대상 | `AI 자동 개발`                | `.github/workflows/ai-development.yml`         | `.github/workflows/ai-reconcile.yml`   |
| 필수 검사         | `테스트 및 빌드`              | `.github/workflows/ci.yml`                     | `.github/rulesets/main.json`           |
| 필수 검사         | `UI 테스트`                   | `.github/workflows/ci.yml`                     | `.github/rulesets/main.json`           |
| 실행 제목         | `AI 자동 개발 · 이슈 #<번호>` | `.github/workflows/ai-development.yml`         | `server/model.ts`                      |

- workflow_run 대상은 대상 워크플로의 `name`입니다. 참조 이름이 바뀌면 호출부도 함께 갱신합니다.
- 필수 검사는 CI Job의 `name`이며 Ruleset의 필수 상태 검사와 같아야 합니다.
- 실행 제목은 워크플로의 `run-name`입니다. 코드는 `이슈 #<번호>` 부분에서 이슈 번호를 읽으므로 이 부분만 고정하고, 앞의 표현은 워크플로가 정합니다.

## 자동 개발 이슈 작성 기준

- 이슈 본문에는 문제와 목표, 관찰할 수 있는 완료 조건, 핵심 재현·검증 방법을 짧게 적습니다. 적용 범위와 선행 이슈는 구현이나 검증에 필요한 경우에 명시합니다. 개발 모델은 본문의 문구를 실행 조건으로 읽으므로 개발 시작 조건·승인 대기·보류는 본문에 쓰지 않고, 실행 승인은 라벨로만 표현합니다. 선행 이슈는 그 변경이 먼저 머지되어야 구현할 수 있는 경우에만 적습니다.
- 현재 코드와 관련 테스트를 확인하고 [자동 개발에서 편집할 수 있는 파일 범위](#이슈에서-ai-초안-pr-만들기)를 대조합니다. 워크플로·자동화 스크립트 등 보호 경로의 수정이 필요하면 해당 작업은 직접 검토하는 경로로 진행합니다. 변경할 동작과 유지할 동작이 맞닿으면 적용할 화면·모드·진입점을 구체적으로 적고, 같은 입력에서 서로 다른 결과가 필요하면 각각의 기대 결과를 완료 기준에 적습니다. 두 요구가 충돌하면 실행을 승인하기 전에 우선순위를 정합니다.
- 구현·테스트 경로와 화면 변경 시 확인할 너비와 모드를 명시합니다. 승인 후에는 요구사항·선행 관계를 변경하지 않습니다. 기존 범위 안의 보충 설명은 [수동 재개](#기준-갱신과-수동-재개)에서 전달합니다.
- 독립적으로 검증하고 머지할 수 있는 단위로 나눕니다. 일부 작업만 선행하면 GitHub의 차단 관계나 같은 저장소 본문에 한 줄씩 `선행 이슈: #12` 또는 `선행 PR: #15`를 사용합니다. 실제 조건만 적습니다. 전체 순서가 필요하면 [순차 실행](#순차-서브-이슈-실행)을 사용합니다.

## 이슈에서 AI 초안 PR 만들기

쓰기 권한자가 열린 이슈에 `ai:develop`을 직접 붙여 개발·독립 리뷰와 조건 충족 시 `main` 자동 머지를 승인합니다. 이 저장소에서 `main` 머지는 Vercel 운영 배포로 이어지므로 자동 머지를 위임하지 않을 때는 승인 전에 `ai:manual-merge`를 붙입니다. 직접 작업하는 PR의 머지·배포는 별도 명시적 승인을 받습니다.

[AI 자동 개발](../.github/workflows/ai-development.yml)은 이슈별로 실행을 직렬화합니다.

1. `v3-issue`는 승인·선행 관계를 확인하고 후보를 격리 검사합니다. `ai/issue-<번호>` 작업 브랜치와 PR에서 현재 기준과 HEAD의 독립 리뷰·필수 CI를 확인합니다.
2. `v3-merge`는 준비된 작업만 기준 브랜치별 대기열에서 처리합니다. 승인과 보류, 기준·HEAD, 검사 결과를 다시 확인합니다. 이슈의 `preview`는 [현재 HEAD의 링크](#공통-엔진용-프리뷰-결과)가 이슈에 게시된 뒤 쓰기 권한자가 확인하고 제거합니다. `ai:manual-merge`도 별도로 해제해야 자동 머지가 가능합니다.
3. `v3-followup`은 머지 차례를 반환한 뒤 실제 결과를 대조하고 필요한 기준 갱신을 처리합니다. HEAD가 바뀌면 격리 검사·독립 리뷰·CI와 해당 프리뷰 확인이 다시 필요합니다. 실제 머지와 최종 HEAD의 검증 근거를 확인한 뒤 이슈를 닫습니다.

### 모델과 편집 범위

[프로젝트 설정](../.github/ai-development.json)의 `version: 2`는 설정 형식입니다. 실행기는 세 워크플로에 고정한 v3 엔진입니다. 신규 승인은 `modelProfile` 생략 시 [adaptive](https://github.com/han41858/ai-dev-workflows/blob/89cd99b3f1d6d9b1e6ee3705052166707f71a5fb7ce6e8e05235fd3c3ee91238/docs/configuration.md#모델-프로필)를 사용합니다. 이전 Claude 전용 라벨은 개발을 시작하지 않습니다.

| 단계                        | 기본 모델       | 상향 모델       |
| --------------------------- | --------------- | --------------- |
| 개발·로컬 검사 보완·CI 보완 | `gpt-6.2-sol`   | `gpt-6.1-terra` |
| 독립 리뷰                   | `gpt-6.1-terra` | `gpt-6.3-astra` |
| 리뷰 반영                   | `gpt-6-luna`    | `gpt-6.1-terra` |

같은 공급자라도 작성·보완에 참여한 모델은 승인할 수 없습니다. 엔진이 요청·응답 모델 이력과 독립성을 확인합니다. 반복된 동일 실패나 차단 등 전환 조건을 충족할 때 남은 예산 안에서 상향합니다. 재개나 상향으로 누적 사용량을 초기화하지 않습니다.

- 편집은 `src/`, `server/`, `api/`, `docs/`, `e2e/`, `README.md`의 허용 확장자(`.ts`, `.tsx`, `.css`, `.md`)에 한정합니다. `api/`와 `e2e/`는 기존 파일만 허용하고 `e2e/`는 `*.spec.ts`로 제한합니다. 워크플로·루트 지침 등 보호 경로 변경은 직접 검토합니다.
- 개발·보완 모델은 빌드와 테스트 환경을 확인하도록 `developmentReadOnly`에 명시된 루트 설정 파일과 `index.html`만 추가로 조회합니다. 편집 및 독립 리뷰 권한은 늘리지 않습니다.

### 자동 개발 실행 한도

[설치 예제](https://github.com/han41858/ai-dev-workflows/blob/89cd99b3f1d6d9b1e6ee3705052166707f71a5fb7ce6e8e05235fd3c3ee91238/examples/automatic/ai-development.json)에 맞춰 누적 요청 160회, 전체 보완 6회, 단계별 보완 3회를 상한으로 둡니다. 누적 상한이 커져 최대 비용이 늘 수 있습니다. 실제 모델 사용량은 실행 요약과 서명된 누계를 확인합니다.

Agentopia에서는 입력·출력과 턴 한도로 개발이 중단된 이력([#537](https://github.com/han41858/agentopia/pull/537), [#585](https://github.com/han41858/agentopia/pull/585), [#654](https://github.com/han41858/agentopia/pull/654))을 반영해 개발 24턴, 리뷰 15턴, 요청당 입력 900,000바이트·출력 32,000토큰, 무응답 120초·요청 900초를 유지합니다. 편집 25건, 기준 갱신 2회, 시도 10회, Job 처리 65분도 유지합니다.

### 순차 서브 이슈 실행

GitHub Native 상위에 `ai:sequential`을 붙이고 개발 승인 전에 검증용 하위까지 직접 연결해 순서를 확정합니다. 하위마다 개별 승인하며 상위에 개발 라벨을 붙이지 않습니다. 선행 이슈의 서명 상태·리뷰·필수 CI·실제 머지 및 완료를 대조합니다. 순서 변경 시 원래 순서를 복구하고 대조합니다. 승인 범위 변경이 필요하면 중단한 뒤 남은 작업만 새로 승인합니다.

### 부모 이슈 완료

[AI 후속 작업 대조](../.github/workflows/ai-reconcile.yml)의 `v3-reconcile`이 순차·병렬 상위의 진행표와 [자동 종료](https://github.com/han41858/ai-dev-workflows/blob/89cd99b3f1d6d9b1e6ee3705052166707f71a5fb7ce6e8e05235fd3c3ee91238/docs/operations.md#외부-상위-이슈-검증)를 담당합니다. 같은 저장소의 열린 상위에 개발·중단 라벨이 없고 직속 하위가 하나 이상이며 모두 완료(`completed`)돼야 합니다. 순차 승인과 순서, 엔진 기록이 있는 하위의 완료 증빙을 확인하고 종료 직전에 다시 대조합니다. 계획 없음·중첩·불완전한 목록은 보류합니다.

엔진은 이전 `closeParent: false`를 무시합니다. 이전 부모 검증의 API 조회 회귀 검사는 필수 CI **테스트 및 빌드**에서 [고정 응답 검사](../.github/scripts/verify-query-fixture.mjs)를 매번 실행합니다. 별도 통합 검사가 필요하면 사전에 검증용 하위를 등록하고 통과할 때까지 열어 둡니다. [#658](https://github.com/han41858/agentopia/issues/658)은 대체 종료된 하위와 별도 계획이 있으므로 Vercel 운영 실측 결과를 직접 확인한 뒤 종료합니다.

### 기준 갱신과 수동 재개

후속 대조는 보호된 `main` 푸시, 작업 PR의 CI와 기본 브랜치의 관련 실행 종료, 이슈 종료·재오픈·수정 및 `ai:stop` 제거, 저장소 신호와 수동 실행으로 시작합니다. 예약 실행은 없습니다. 이벤트 자체는 승인 근거가 아닙니다. 실행 누락이나 GitHub 화면에서 하위 관계만 바꾼 경우 서명 상태와 실제 PR·사용량·미확정 쓰기를 먼저 대조합니다.

- 대조만 다시 요청하려면 `gh workflow run ai-reconcile.yml --ref main`을 사용합니다. 특정 이슈는 `AI 자동 개발`에서 번호를 지정하고 자동 인계 전용 `checkpoint`는 비웁니다. 기존 승인에 따라 실제 개발이 이어질 수 있습니다.
- `ai:stop`은 다음 확인 지점에서 중단합니다. 제거만으로 중단이 풀리지 않습니다. 원격 쓰기의 반영 여부를 확인하고 원인을 해결한 뒤 쓰기 권한자가 기본 브랜치에서 `resume=true`를 지정합니다. `development_note`에는 비밀 없이 보충 설명만 적습니다. 한도 소진·미확정 예약은 [수동 재개 절차](https://github.com/han41858/ai-dev-workflows/blob/89cd99b3f1d6d9b1e6ee3705052166707f71a5fb7ce6e8e05235fd3c3ee91238/docs/troubleshooting.md#수동-재개)를 따릅니다.
- 이전 상태는 새 승인으로 전환하지 않습니다. [전환과 복귀](https://github.com/han41858/ai-dev-workflows/blob/89cd99b3f1d6d9b1e6ee3705052166707f71a5fb7ce6e8e05235fd3c3ee91238/docs/v3-transition.md) 전 신규 승인을 멈추고 실행·대기열·미게시 후보·열린 PR·미확정 쓰기와 사용량을 확인합니다. 미결 건을 정리한 뒤 관련 설정과 세 호출부를 함께 교체하거나 복원합니다. 상태 댓글을 지우거나 라벨을 반복 부여하지 않습니다.

### 상태 기록 공통 필드

[journal.mjs](../.github/scripts/ai-development/journal.mjs)는 [상태 기록 회귀 테스트](../server/state-record.test.ts)에서 자체 엔진 시절의 댓글 형식을 재현할 때만 사용합니다. 현재 운영 기록은 공통 엔진이 작성합니다.

[서명 상태](https://github.com/han41858/ai-dev-workflows/blob/89cd99b3f1d6d9b1e6ee3705052166707f71a5fb7ce6e8e05235fd3c3ee91238/docs/v3-checkpoint.md)는 v3 내부 기록과 외부 표시용 `common.version: 1`을 구분합니다. Agentopia는 [상태 기록의 구분](github.md#상태-기록의-구분)에 따라 이전 v2와 v3의 공통 필드를 읽습니다. 표시용 댓글이나 배지는 머지·재개 증빙으로 사용하지 않습니다. [상태 판정](../server/model.ts)의 `limitReasons`에 있는 `reasonCode`만 한도 경고로 표시합니다. 예를 들어 `input_limit`은 모델 요청 크기 상한, `budget_exhausted`는 자동 처리 한도 소진입니다.

### 설치와 검증

[도입 절차](https://github.com/han41858/ai-dev-workflows/blob/89cd99b3f1d6d9b1e6ee3705052166707f71a5fb7ce6e8e05235fd3c3ee91238/docs/adoption.md)와 [갱신 조건](https://github.com/han41858/ai-dev-workflows/blob/89cd99b3f1d6d9b1e6ee3705052166707f71a5fb7ce6e8e05235fd3c3ee91238/docs/updates.md)을 확인합니다. `ai-development` Environment를 `main`에 한정하고, 상태 서명용 `AI_STATE_KEY`, 이 저장소의 Contents·Pull requests 읽기/쓰기용 `AI_GITHUB_TOKEN`, 신규 모델 호출용 `OPENAI_API_KEY`를 보호합니다. 이전 교차 공급자 구성이나 복귀에 필요한 `ANTHROPIC_API_KEY`, `AI_CODEX_MODEL`, `AI_CLAUDE_MODEL`은 유지합니다. 신규 프로필의 모델은 엔진이 정합니다. 후속 대조에는 PAT나 모델 키를 전달하지 않습니다.

세 호출부를 동일한 전체 SHA로 고정하고 해당 커밋의 공통 엔진 디렉터리에서 `node scripts/adopt.ts /path/to/agentopia --check`를 실행합니다. [자동 개발 호환성](../.github/workflows/ai-compatibility.yml)과 [필수 CI](#검증)를 최신 PR HEAD에서 확인합니다. 설치 검사만으로는 실제 Ruleset·Environment 보호, 키 유효성, 모델 접근 권한이나 유료 실행의 성공을 확인할 수 없습니다.

#### 검사용 이미지와 전환 검증

`.github/ai-validation/Dockerfile`은 현재 잠금 파일로 Node 의존성과 Chromium headless shell을 이미지에 준비합니다. `AI 개발 검사용 이미지` 워크플로는 이미지 구성, 잠금 파일, 제품 코드나 UI 테스트가 바뀌는 PR에서 이미지를 빌드하고, 네트워크를 차단한 컨테이너에서 포맷·Node 테스트·빌드·UI 테스트를 실행합니다. 로컬에서도 커밋한 후보에서 같은 검사를 실행할 수 있습니다.

```sh
docker build -f .github/ai-validation/Dockerfile -t agentopia-ai-validation .
bash .github/ai-validation/smoke.sh agentopia-ai-validation
```

이미지를 게시할 때는 `main`의 워크플로를 `publish` 입력으로 수동 실행합니다. 검증이 끝난 이미지가 재빌드 없이 GHCR에 게시되고 실행 요약에 다이제스트가 기록됩니다. 공통 엔진 설정에는 게시된 다이제스트를 고정합니다. 비공개 GHCR 패키지는 Agentopia Actions의 패키지 읽기 권한과 공통 Action의 `private-ghcr: true`를 사용합니다. 후보의 `package.json` 또는 `package-lock.json`이 이미지와 달라지면 새 이미지로 다시 검증합니다. `stages.json`의 `format`과 `checks`를 `smoke.sh`에서 그대로 사용합니다. 프로젝트 설정의 `format`과 `checks`도 같은 명령을 유지합니다.

### 공통 지침 적용 기록

[자동화 지침](https://github.com/han41858/ai-native/blob/ec1fedf3ca9a09a5a31a56974bda0da777a1498b/docs/ai-automation.md)과 [점검표](https://github.com/han41858/ai-native/blob/ec1fedf3ca9a09a5a31a56974bda0da777a1498b/docs/ai-automation-checklist.md)에 따른 전환 기준입니다. 실제 검증 결과와 미확인 항목은 전환 PR에 기록합니다.

| 항목                  | 현재 값                                                                                                                                                                                                                    |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 검토한 ai-native 커밋 | `ec1fedf3ca9a09a5a31a56974bda0da777a1498b`                                                                                                                                                                                 |
| 자동화 엔진           | [ai-dev-workflows](https://github.com/han41858/ai-dev-workflows/blob/89cd99b3f1d6d9b1e6ee3705052166707f71a5fb7ce6e8e05235fd3c3ee91238/docs/adoption.md) `89cd99b3f1d6d9b1e6ee3705052166707f71a5fb7ce6e8e05235fd3c3ee91238` |
| 검토한 기준           | `main` `1948ddc384f6c739eb05ceba6926344a61fbf9c9`                                                                                                                                                                          |
| 정책·승인             | [프로젝트 설정](../.github/ai-development.json)과 [모델·편집 범위](#모델과-편집-범위), 이슈별 `ai:develop`                                                                                                                 |
| 검증·배포             | [검증](#검증) 및 [머지 조건](#이슈에서-ai-초안-pr-만들기) 충족 후 `main` 머지 시 Vercel 운영 배포                                                                                                                          |
