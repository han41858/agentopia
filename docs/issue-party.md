# 이슈 파티 표시 / Issue party display

월드 모드와 간단 모드는 같은 판정을 적용합니다. 열린 이슈나 PR에 귀속되는 자동 개발 실행이 시작됐거나 종료된 기록, 또는 연결된 CI 기록이 확인되면 GitHub 캐릭터를 표시합니다. 자동 개발이 시작되기 전의 대기 기록, 건너뛴 자동 개발 실행, 승인 라벨, Codex·Claude의 리뷰나 커밋만으로는 GitHub 캐릭터를 표시하지 않습니다.

현재 담당자는 GitHub Actions 상태 기록의 `developer`·`reviewer` 필드로만 정합니다. 댓글의 진행 목록 문장은 해석하지 않으므로, 담당자 필드가 비어 있으면 진행 목록에 이름이 적혀 있어도 담당 AI를 표시하지 않습니다. 개발자 필드가 없을 때는 작업 브랜치 이름의 `-codex`·`-claude` 접미사만 참고합니다.

파티는 GitHub, 개발자, 리뷰어 순으로 표시합니다. 개발에서 리뷰로 넘어가면 개발 AI는 대기하고 리뷰 AI만 활성화됩니다. 리뷰를 재시도해도 상태 기록에 개발자가 남아 있으면 개발 AI는 이슈와 PR에 대기 상태로 남습니다. CI 대기와 실행 종료 시 개발·리뷰 AI는 참여 이력으로만 남습니다. 연결된 PR의 현재 HEAD에서 CI가 실행 중이면 GitHub 캐릭터가 움직이고 ‘CI 실행 중’으로 표시합니다. 실제 작업 중인 열린 이슈에서는 자동 개발 실행이 `in_progress`이고 활성 Codex·Claude가 확인되지 않아도 GitHub 캐릭터가 움직이며, 이슈 마커의 접근성 이름과 상세에 ‘자동화 실행 중’을 표시합니다. 담당 AI가 확인되면 해당 AI가 움직이고, 동시에 실행되는 CI 표시는 유지됩니다. 모션 줄이기를 켜면 움직임 대신 ▶로 실행을 표시합니다. 이 자동 개발 표시는 이슈에만 적용하며, 대기·종료·건너뛴 실행이나 사람 확인 상태를 활성화하지 않습니다. 실행 중인 작업을 표시할 조건이 없으면 참여 기록이 있는 GitHub 캐릭터는 대기 상태로 남습니다. 이전 HEAD의 CI는 참여 이력으로만 표시합니다. 열린 이슈가 CI를 통과해 병합을 기다리면 ‘CI 성공’으로 표시합니다.

두 모드의 [상태 배지](world-map.md#작업과-모험가)는 몬스터 그림 우측 상단에 고정하며, 시계(정상 대기), 체크 원(이슈 종료 대기), 일시정지(`ai:stop` 중단), 새로고침(재시도 대기), 경고 삼각형(한도·시간 초과로 인한 중단), 물음표(사람 조치 필요), 점선 원(확인 중)으로 구분합니다. ‘확인 중’ 상태에서는 직전 확인 상태를 상세에 남기고 캐릭터의 활성 표시를 끕니다. 배지는 항상 정적이며 툴팁·마커 접근성 이름·상세 팝업에는 단계 문구를 사용합니다.

상태 배지는 원인이 있는 대상에만 표시하며, PR이 연결됐다는 이유만으로 같은 배지를 이슈와 PR 양쪽에 표시하지 않습니다. 이슈에는 이슈 자체의 상태를 표시합니다. 최근 10분에 갱신된 `ai:develop` 이슈의 Actions 조회가 성공하고 조회 범위에서 실행을 아직 관측하지 못하면 **실행 요청됨**, 개발 실행이 대기열에 있으면 실행 대기 또는 재시도 대기, 순차 개발 하위 이슈의 실행이 체크포인트 없이 성공 종료하면 **순서 대기**, 최신 유효 기록이 `waiting_dependency`이고 해당 개발 실행이 성공 종료하면 회색 시계와 **선행 작업 대기**, PR 병합 후 이슈가 열려 있으면 **이슈 종료 대기**입니다. CI 실행 대기, **리뷰 대기**, **머지 대기**, **재시도 대기**, **프리뷰 준비 중**, 프리뷰 승인 대기와 현재 HEAD의 CI 실패는 [해당 PR](pr-party.md#상태-배지의-귀속)에만 표시하고, 이슈에는 일시정지나 물음표를 중복 표시하지 않습니다.

현재 개발 실행이 취소되면 물음표와 **취소됨**을, 시간 초과로 종료되면 주황색 경고 삼각형과 **시간 초과**를 표시합니다. 상태 기록의 `reasonCode`가 [한도 사유](development.md#상태-기록-공통-필드)이면 `needs_human`·`failed`도 물음표 대신 경고 삼각형과 그 사유(예: **모델 요청 크기 상한 도달**)를 표시합니다. 사유 코드가 없거나 목록에 없으면 물음표를 유지합니다. 개발·리뷰·수정 중인 기록을 남긴 채 실행이 끝나면 물음표와 **작업 종료 후 기록 없음**을 표시하지만, `merging`은 머지 단계로 유지합니다. `ai:stop`, 개발 실행의 실패, 그리고 PR 단계로 기록되지 않은 `needs_human`·`failed`의 물음표는 이슈에 표시하며 위 단계 문구보다 우선합니다. 상태 기록이 현재 PR 번호와 HEAD를 가리키고 `phase`가 `ci`·`ci_repair`·`review`·`revision`이거나 `reasonCode`가 CI 사유이면 그 중단은 PR에만 표시합니다. 근거가 부족하면 이슈의 기존 표시를 유지합니다. 이슈 자체의 중단과 PR의 상태가 함께 있으면 각각 표시합니다. 이전 실행·시도와 이전 PR HEAD의 결과는 현재 판정을 덮지 않습니다.

완료 워크플로가 실행 중이면 GitHub Actions 캐릭터를 활성화합니다. 독립 완료 실행은 워크플로 경로와 이슈 번호가 포함된 실행 제목, 또는 현재 작업 PR과 HEAD가 일치하는 연결 정보로 식별합니다. 최신 완료 실행이 실패하면 이슈에 **완료 단계 실패**를 표시합니다. 이슈의 자동화 활성 표시는 체크포인트의 PR 번호와 HEAD가 현재 작업 PR과 일치할 때 PR에도 표시합니다.

## 이슈 팝업의 서브 이슈

월드 모드와 간단 모드의 이슈 팝업은 지도에서 사라진 닫힌 자식도 포함해 GitHub에서 직접 연결한 서브 이슈의 상태와 링크를 보여 줍니다. 전체 목록을 확인했을 때만 완료 집계를 표시하며, 종료 사유가 `completed`인 항목만 완료로 셉니다. 목록이 비어 있다고 확인되면 섹션을 생략합니다. 기존 조회 결과를 우선 사용하며, 목록이 불완전하면 팝업을 열 때 나머지를 조회합니다. 조회가 일부만 성공해도 이미 확인한 링크는 남습니다. 초기 목록에 추가 페이지를 합칠 때 같은 URL은 최신 조회 내용으로 갱신합니다. 목록은 상태와 관계없이 이슈 번호의 숫자 오름차순으로 표시하며, 번호가 같으면 URL 문자열순으로 표시합니다.

## English

World and Simple modes use the same rules. An open issue or pull request shows the GitHub character when there is evidence that an associated development workflow started or finished, or that associated CI was recorded. An approval label, an unstarted development run, a skipped development run, or Codex or Claude reviews or commits alone do not show the GitHub character.

Assignments come only from the `developer` and `reviewer` fields of the GitHub Actions state record. The wording of the progress list in the comment is not read, so an empty field shows no assigned AI even when the list names one. Without a developer field, only the `-codex` or `-claude` suffix of the work branch is used.

The party is displayed in GitHub, developer, reviewer order. During review, only the reviewer is active and the developer remains visible at rest. During a review retry, a developer still named in the state record stays visible at rest on both the issue and the PR. While waiting for CI or after the run ends, developers and reviewers are shown only as participants. The GitHub character moves and shows the CI status while CI is running on the linked pull request’s current HEAD. On an open issue with active development work, the GitHub character also moves when the development run is `in_progress` but neither Codex nor Claude is confirmed active. The issue marker’s accessible name and the issue dialog show that automation is running. Once an AI is confirmed active, that character moves instead, without suppressing concurrent CI. Reduced motion uses ▶ instead of animation. The automation fallback is issue-only and does not activate queued, finished, skipped, or human-attention runs. Otherwise, the GitHub character stays at rest when participation was recorded. CI for an older HEAD counts only as history. An open issue that has passed CI and is ready to merge shows CI success.

Both modes use the same [status badges](world-map.md#작업과-모험가): pause for waiting, a magnifying glass for preview approval, a question mark for human action, and a dashed circle for an unverified status. The unverified badge is reserved for failed lookups or insufficient data and is not yet shown in live reports. Badges never animate. Tooltips, marker accessible names, and detail dialogs use the phase label.

Open issues also show a pause badge in the gaps between stages: execution requested but not observed, review pending after pre-review CI passes, merge pending after CI passes on the current HEAD, retry pending, preview preparation before both the check and approval notice are confirmed, and issue closure pending after the PR merges. An open issue shows a gray clock for **Waiting for predecessor work** when its latest valid state record is `waiting_dependency` and the development run that wrote it succeeded.

A current cancellation or timeout shows a question mark. So does a finished run that left an in-progress development, review, or revision checkpoint; `merging` remains a merge phase. Confirmed human intervention (`needs_human`, `ai:stop`, or a confirmed failure) takes priority. Older runs, attempts, and PR HEADs are history and do not override the current phase.

### Sub-issues in the issue dialog

The issue dialog in World and Simple modes shows the status and GitHub link for each directly linked sub-issue, including closed children that no longer appear on the map. The completion count appears only when the whole list is known, and counts only issues closed as `completed`. A confirmed empty list is hidden. The dialog uses existing results first, fetches missing pages on open, and keeps known links visible if a lookup is incomplete. When merging additional pages, it keeps the latest entry for each URL. The list is sorted by issue number in ascending numeric order regardless of status, with ties broken by URL.
