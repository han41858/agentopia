<div align="center">
  <img src="assets/brand/apple-touch-icon.png" width="112" height="112" alt="" />
  <h1>Agentopia</h1>
  <p><strong>GitHub 저장소를 RPG 월드맵으로 보는 읽기 전용 웹앱</strong></p>
  <p>
    <a href="https://agentopia-five.vercel.app/">월드맵 열기</a>
    · <a href="docs/world-map.md">월드맵 읽기</a>
    · <a href="docs/assets.md">SVG 도감</a>
  </p>
</div>

## 월드맵 한눈에 보기

|                                   왕국                                    |                                     몬스터                                      |                                   개발 시설                                   |                                                                                                                                 모험가                                                                                                                                 |
| :-----------------------------------------------------------------------: | :-----------------------------------------------------------------------------: | :---------------------------------------------------------------------------: | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------: |
| <img src="assets/kingdom/palace.svg" width="56" height="56" alt="왕궁" /> | <img src="assets/characters/monster.svg" width="44" height="44" alt="몬스터" /> | <img src="assets/facilities/forge.svg" width="48" height="48" alt="대장간" /> | <img src="assets/characters/party-leader.svg" width="28" height="28" alt="GitHub" /> <img src="assets/characters/adventurer-codex.svg" width="28" height="28" alt="Codex" /> <img src="assets/characters/adventurer-claude.svg" width="28" height="28" alt="Claude" /> |
|                               GitHub 저장소                               |                               성벽 밖의 열린 이슈                               |                               성벽 안의 열린 PR                               |                                                                                                                     GitHub Actions와 AI 작업 참여                                                                                                                      |

몬스터나 시설을 선택하면 연결된 이슈·PR과 GitHub Actions 실행을 볼 수 있습니다. 실행 상태와 시작 시각(브라우저 현지 시간), 실패 사유나 사람 확인이 필요한 이유도 상세 화면에서 확인할 수 있습니다.

## 시작하기

1. 상단 **저장소 관리**에서 저장소 주소나 `owner/repo`를 입력해 목록에 넣으세요. 계정 이름으로 검색하면 여러 저장소를 골라 추가하거나 제거할 수 있습니다.
2. **월드맵 왕국** 목록의 왼쪽 핸들을 끌거나 위·아래 방향키로 순서를 바꾸세요. 터치 화면에서는 핸들을 길게 누른 뒤 끕니다. 해와 달로 휴면 상태를 편집할 수 있습니다. **저장**을 누르면 추가·제거·순서·휴면 변경이 한 번에 반영됩니다.
3. 브라우저 주소를 북마크하거나 복사해 두면 왕국 목록·순서·표시 모드를 다시 열 수 있습니다. 공유 주소에는 휴면 상태와 비공개 저장소 이름이 포함될 수 있습니다. 왕궁 상세에서 왕국을 잠들게 하면 조회와 앱 아이콘 배지 집계가 중단됩니다. [월드맵 주소 공유 안내](docs/github.md#월드맵-주소-공유)

화면이 좁으면 오른쪽 위 책갈피(⌄)를 눌러 상단 도구를 아래로 펼치세요. 공개 저장소는 바로 볼 수 있고, 비공개 저장소는 티켓 버튼에서 GitHub 토큰을 연결하면 됩니다. 브라우저나 운영체제의 설치·홈 화면 추가 기능으로 앱처럼 열 수도 있습니다. [앱으로 설치 안내](docs/world-map.md#앱으로-설치)

### 로컬 실행

Node.js 24와 npm이 필요합니다. 다음 명령을 실행한 뒤 터미널에 표시된 주소를 여세요.

```bash
npm ci
npm run dev
```

## 문서

- 몬스터, 모험가, 브랜치 도로망과 유산의 의미를 확인합니다. [월드맵 읽기](docs/world-map.md)
- 캐릭터와 건물 원본, PR 제목별 시설 대응표를 확인합니다. [SVG 도감](docs/assets.md)
- 저장소 관리, 토큰 권한, 갱신 주기와 API 사용량을 확인합니다. [GitHub 연결과 데이터](docs/github.md)
- 코드 위치, 검증 명령, Vercel 설정과 자동 개발 운영 절차를 확인합니다. [개발과 배포](docs/development.md)
- [프로젝트 지침](AGENTS.md), [공통 자동화 지침](https://github.com/han41858/ai-native/blob/ec1fedf3ca9a09a5a31a56974bda0da777a1498b/docs/ai-automation.md)과 [공통 엔진 도입 절차](https://github.com/han41858/ai-dev-workflows/blob/89cd99b3f1d6d9b1e6ee3705052166707f71a5fb7ce6e8e05235fd3c3ee91238/docs/adoption.md)를 참고합니다.
