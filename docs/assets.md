# SVG 도감

월드맵과 상세 화면은 같은 SVG 원본을 사용합니다. 데스크톱 기준 왕궁은 96px, 개발 광장은 80px, PR 시설은 48px입니다. 모험가는 28px, 파티장은 32px입니다. 연결된 커밋 수에 따라 일반 몬스터는 32~56px, 보스는 64~80px로 자랍니다. 유산은 누적 지표에 따라 40~88px로 성장합니다. 모바일에서는 월드맵 전체에 같은 배율을 적용합니다. 모든 SVG는 `vector-effect: non-scaling-stroke`를 사용해, 표시 크기와 관계없이 외곽선이 1.5px로 그려집니다. 왕궁, 개발 광장, 해자와 다리, 유산은 그 위에 외곽선 없는 면으로 음영과 장식을 더해, 크게 표시될수록 세부가 드러납니다. PR 시설과 캐릭터는 외곽선 위주의 단순한 그림을 유지합니다. 파일명을 누르면 원본을 열 수 있습니다.

## 캐릭터와 몬스터

캐릭터 그림은 작업 역할을 나타냅니다. 확인된 공급자와 모델은 이슈·PR 상세에 표시합니다.

| 미리보기                                              | 이름        | 표시 기준                        | 원본                                                                |
| ----------------------------------------------------- | ----------- | -------------------------------- | ------------------------------------------------------------------- |
| ![파티장](../assets/characters/party-leader.svg)      | 파티장      | 준비, PR 게시, 머지 등 작업 진행 | [party-leader.svg](../assets/characters/party-leader.svg)           |
| ![기획자](../assets/characters/adventurer-gemini.svg) | 기획자      | 범례에 표시                      | [adventurer-gemini.svg](../assets/characters/adventurer-gemini.svg) |
| ![개발자](../assets/characters/adventurer-codex.svg)  | 개발자      | 개발과 보완 참여                 | [adventurer-codex.svg](../assets/characters/adventurer-codex.svg)   |
| ![검토자](../assets/characters/adventurer-claude.svg) | 검토자      | 리뷰 참여                        | [adventurer-claude.svg](../assets/characters/adventurer-claude.svg) |
| ![검증자](../assets/characters/adventurer-grok.svg)   | 검증자      | 로컬 검사와 CI 참여              | [adventurer-grok.svg](../assets/characters/adventurer-grok.svg)     |
| ![몬스터](../assets/characters/monster.svg)           | 몬스터      | 일반 이슈                        | [monster.svg](../assets/characters/monster.svg)                     |
| ![보스 몬스터](../assets/characters/monster-boss.svg) | 보스 몬스터 | 하위 이슈가 있는 상위 이슈       | [monster-boss.svg](../assets/characters/monster-boss.svg)           |

## 왕궁과 유산

월드 모드의 왕궁과 유산은 왕국 배경색과 같은 색상(hue) 계열로 일부를 칠해 왕국을 구분합니다. 왕궁은 중앙과 양쪽 탑 지붕, 기록 보관소와 현자의 서고는 지붕에 왕국색을 씁니다. 기록 보관소 명판의 두 줄 문양, 영웅의 전당 메달, 완공 기념비 꼭대기 장식에도 왕국색을 쓰며, 뒤의 면과 구분되도록 명도를 조정합니다. 기록 보관소의 문은 갈색, 현자의 서고 창문은 하늘색으로 고정합니다. 외곽선, 벽체, 석재, 깃발과 나머지 장식은 원본 색을 유지합니다. 같은 왕국의 유산 상세 화면도 같은 색을 쓰고, 왕국 밖의 머리글 왕궁과 원본 파일은 기본색으로 표시됩니다. 원본 SVG에서 왕국색을 받는 도형에는 `kingdom-roof`, `kingdom-roof-shadow`, `kingdom-roof-highlight`, `kingdom-accent`, `kingdom-accent-shadow` 클래스가 붙어 있고, 같은 이름의 CSS 변수가 없으면 원래 색으로 그려집니다. 간단 모드는 기존 등급별 유산 아이콘을 사용합니다.

왕궁 균열은 왕궁 그림을 바꾸지 않고 같은 위치와 크기로 그 위에 겹치는 투명 배경 그림입니다. 벽면 안에서만 갈라지며 지붕, 문, 깃발과 왕국색은 가리지 않습니다. 금이 끝으로 갈수록 가늘어지도록 선마다 굵기를 달리하므로, 다른 SVG와 달리 `vector-effect: non-scaling-stroke`를 쓰지 않고 표시 크기에 따라 굵기가 함께 변합니다. 간단 모드는 왕궁 기호와 같은 선 색의 균열 기호를 겹칩니다.

짐은 광장 그림을 바꾸지 않고 광장 오른쪽 아래에 겹쳐 놓는 나무 상자입니다. 폭은 20·28·36px, 높이는 36px이며 왕국색과 애니메이션을 쓰지 않습니다. 간단 모드는 상자 수만큼 작은 사각형을 같은 자리에 쌓습니다.

| 미리보기                                                    | 이름        | 표시 기준                                 | 원본                                                                     |
| ----------------------------------------------------------- | ----------- | ----------------------------------------- | ------------------------------------------------------------------------ |
| ![왕궁](../assets/kingdom/palace.svg)                       | 왕궁        | 저장소의 중심                             | [palace.svg](../assets/kingdom/palace.svg)                               |
| ![왕궁 균열](../assets/kingdom/palace-crack.svg)            | 왕궁 균열   | 왕궁 브랜치의 워크플로 실패               | [palace-crack.svg](../assets/kingdom/palace-crack.svg)                   |
| ![왕궁 자물쇠](../assets/kingdom/palace-lock.svg)           | 왕궁 자물쇠 | 비공개로 확인된 저장소                    | [palace-lock.svg](../assets/kingdom/palace-lock.svg)                     |
| ![광장](../assets/kingdom/plaza.svg)                        | 개발 광장   | 개발 활동의 중심                          | [plaza.svg](../assets/kingdom/plaza.svg)                                 |
| ![짐 소형](../assets/kingdom/plaza-cargo-1.svg)             | 짐(소형)    | 왕궁에 반영되지 않은 `dev` 커밋 1~4개     | [plaza-cargo-1.svg](../assets/kingdom/plaza-cargo-1.svg)                 |
| ![짐 중형](../assets/kingdom/plaza-cargo-2.svg)             | 짐(중형)    | 왕궁에 반영되지 않은 `dev` 커밋 5~9개     | [plaza-cargo-2.svg](../assets/kingdom/plaza-cargo-2.svg)                 |
| ![짐 대형](../assets/kingdom/plaza-cargo-3.svg)             | 짐(대형)    | 왕궁에 반영되지 않은 `dev` 커밋 10개 이상 | [plaza-cargo-3.svg](../assets/kingdom/plaza-cargo-3.svg)                 |
| ![해자와 다리](../assets/kingdom/moat-bridge.svg)           | 해자와 다리 | 왕궁과 개발 광장 사이                     | [moat-bridge.svg](../assets/kingdom/moat-bridge.svg)                     |
| ![완공 기념비](../assets/kingdom/legacy-monument.svg)       | 완공 기념비 | 머지된 PR                                 | [legacy-monument.svg](../assets/kingdom/legacy-monument.svg)             |
| ![영웅의 전당](../assets/kingdom/legacy-hall-of-heroes.svg) | 영웅의 전당 | completed 사유로 종료된 이슈              | [legacy-hall-of-heroes.svg](../assets/kingdom/legacy-hall-of-heroes.svg) |
| ![기록 보관소](../assets/kingdom/legacy-archive.svg)        | 기록 보관소 | 이슈·PR 대화와 코드 인라인 댓글           | [legacy-archive.svg](../assets/kingdom/legacy-archive.svg)               |
| ![현자의 서고](../assets/kingdom/legacy-sage-library.svg)   | 현자의 서고 | 제출된 PR 리뷰                            | [legacy-sage-library.svg](../assets/kingdom/legacy-sage-library.svg)     |

## PR 시설

PR 제목 맨 앞의 GitMoji가 시설을 결정합니다.

| 미리보기                                                     | 이름           | 표시 기준                                                                            | 원본                                                                        |
| ------------------------------------------------------------ | -------------- | ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| ![대장간](../assets/facilities/forge.svg)                    | 대장간         | ✨ 기능 추가                                                                         | [forge.svg](../assets/facilities/forge.svg)                                 |
| ![성벽 수리 현장](../assets/facilities/wall-repair.svg)      | 성벽 수리 현장 | 🐛 버그 수정                                                                         | [wall-repair.svg](../assets/facilities/wall-repair.svg)                     |
| ![정원](../assets/facilities/garden.svg)                     | 정원           | 💄 🎨 💬 디자인·문구 개선                                                            | [garden.svg](../assets/facilities/garden.svg)                               |
| ![도서관](../assets/facilities/library.svg)                  | 도서관         | 📝 문서                                                                              | [library.svg](../assets/facilities/library.svg)                             |
| ![훈련장](../assets/facilities/training-ground.svg)          | 훈련장         | ✅ 🧪 테스트·검증                                                                    | [training-ground.svg](../assets/facilities/training-ground.svg)             |
| ![기계 공방](../assets/facilities/machine-workshop.svg)      | 기계 공방      | ⚡ 성능                                                                              | [machine-workshop.svg](../assets/facilities/machine-workshop.svg)           |
| ![건축 공방](../assets/facilities/architecture-workshop.svg) | 건축 공방      | ♻️ 🔀 🧹 🗂️ 리팩터링·통합·구조 정리. 미분류 PR의 기본 공방도 같은 그림을 사용합니다. | [architecture-workshop.svg](../assets/facilities/architecture-workshop.svg) |
| ![경비탑](../assets/facilities/guard-tower.svg)              | 경비탑         | 🔒 🔐 보안·인증·권한                                                                 | [guard-tower.svg](../assets/facilities/guard-tower.svg)                     |
| ![릴리즈 포탈](../assets/facilities/portal.svg)              | 릴리즈 포탈    | 🚀 🔖 배포·릴리스                                                                    | [portal.svg](../assets/facilities/portal.svg)                               |
| ![관제탑](../assets/facilities/control-tower.svg)            | 관제탑         | 👷 💚 🤖 🚦 CI·AI 자동화·실행 제어                                                   | [control-tower.svg](../assets/facilities/control-tower.svg)                 |
| ![보급소](../assets/facilities/supply-depot.svg)             | 보급소         | 🔧 📦 ⬆️ ⬇️ 🏷️ 🍱 🗃️ 설정·의존성·에셋·데이터                                         | [supply-depot.svg](../assets/facilities/supply-depot.svg)                   |
| ![관측소](../assets/facilities/observatory.svg)              | 관측소         | 📈 🔊 📊 분석·로그·계측                                                              | [observatory.svg](../assets/facilities/observatory.svg)                     |
| ![철거 현장](../assets/facilities/demolition-site.svg)       | 철거 현장      | 🔥 코드·기능 제거                                                                    | [demolition-site.svg](../assets/facilities/demolition-site.svg)             |

등록되지 않은 이모지로 시작하거나 이모지가 없는 제목은 기본 공방으로 표시합니다. 철거 현장은 계단식으로 해체한 벽, 가지런히 쌓은 돌과 곡괭이로 의도한 철거를 나타내며, 성벽 수리 현장이나 왕궁의 균열과 구분되도록 불·연기·경고색을 쓰지 않습니다. 간단 모드에서는 모든 시설이 같은 사각형 기호를 쓰고, 철거 현장의 작업 도구는 곡괭이입니다.

그림과 화면의 대응 관계는 [SVG 등록 목록](../src/world-art.tsx), PR 제목 분류 규칙은 [시설 분류 코드](../src/facility-kind.ts)에서 확인할 수 있습니다.

## 사이트 아이콘

브라우저 탭과 홈 화면에 쓰는 아이콘입니다. 월드맵의 왕궁과 같은 구성이지만, 작은 크기에 맞춰 비율과 선 굵기를 조정한 별도 그림이며 월드맵에는 쓰지 않습니다. 배경은 투명입니다. 16px에서도 선이 뭉치지 않도록 외곽선 굵기를 고정하지 않고 크기에 따라 함께 줄어들게 했습니다. `index.html`은 32px PNG와 SVG를 함께 선언합니다. SVG 아이콘을 지원하는 브라우저는 SVG를, 그렇지 않은 브라우저는 PNG를 씁니다. 홈 화면 아이콘은 같은 그림에 여백을 둔 180px PNG이며 배경을 넣지 않았습니다. 두 PNG는 SVG에서 변환한 것이므로 SVG를 고치면 다시 만듭니다.

| 미리보기                                                     | 이름               | 표시 기준                               | 원본                                                                                         |
| ------------------------------------------------------------ | ------------------ | --------------------------------------- | -------------------------------------------------------------------------------------------- |
| ![사이트 아이콘](../assets/brand/favicon.svg)                | 사이트 아이콘      | 브라우저 탭과 북마크                    | [favicon.svg](../assets/brand/favicon.svg), [favicon-32.png](../assets/brand/favicon-32.png) |
| ![홈 화면 아이콘](../assets/brand/apple-touch-icon.png)      | 홈 화면 아이콘     | 홈 화면에 추가한 바로가기               | [apple-touch-icon.png](../assets/brand/apple-touch-icon.png)                                 |
| ![설치 아이콘](../public/icons/icon-192.png)                 | 설치 아이콘        | 웹 앱 매니페스트의 192px·512px 아이콘   | [icon-192.png](../public/icons/icon-192.png), [icon-512.png](../public/icons/icon-512.png)   |
| ![마스크 설치 아이콘](../public/icons/icon-maskable-512.png) | 마스크 설치 아이콘 | 운영체제가 모양을 잘라 쓰는 설치 아이콘 | [icon-maskable-512.png](../public/icons/icon-maskable-512.png)                               |

설치 아이콘은 웹 앱 매니페스트(`public/manifest.webmanifest`)가 고정된 주소로 참조하므로 빌드에서 파일명이 바뀌지 않는 `public/icons/`에 둡니다. 192px·512px 아이콘은 사이트 아이콘 SVG를 투명 배경에 84% 크기로 넣은 PNG입니다. 마스크 설치 아이콘은 테마색(`#4c8254`) 단색 배경 위에 같은 그림을 60% 크기로 넣어, 잘려도 그림이 가운데 안전 영역(지름 80%의 원) 안에 남습니다. 세 PNG도 SVG에서 변환한 것이므로 SVG를 고치면 다시 만듭니다.
