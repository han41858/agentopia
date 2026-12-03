# 이슈 파티 표시 / Issue party display

월드 모드와 간단 모드는 같은 판정을 적용합니다. 열린 이슈나 PR에 귀속되는 자동 개발 실행이 시작됐거나 종료된 기록, 또는 연결된 CI 기록이 확인되면 GitHub 캐릭터를 표시합니다. 자동 개발이 시작되기 전의 대기 기록, 건너뛴 자동 개발 실행, 승인 라벨, Codex·Claude의 리뷰나 커밋만으로는 GitHub 캐릭터를 표시하지 않습니다.

현재 담당자는 구조화된 GitHub Actions 상태 기록을 우선합니다. 담당자가 비어 있으면 같은 이슈·실행·시도의 상태 댓글이 그 시도 시작 이후에 작성된 경우에만, 진행 목록에서 현재 단계와 일치하는 마지막 명시적 담당자를 사용합니다. 시도 번호가 없는 마커는 첫 실행 시도로만 해석합니다. 이전에 작성된 댓글을 수정하거나 작성 시각을 확인할 수 없는 경우의 진행 목록은 참여 이력에만 사용합니다.

파티는 GitHub, 개발자, 리뷰어 순으로 표시합니다. 개발에서 리뷰로 넘어가면 개발 AI는 대기하고 리뷰 AI만 활성화됩니다. 리뷰를 재시도해도 같은 작업 PR에 연결된 이전 봇 실행 기록에서 개발 참여가 확인되면 개발 AI는 이슈와 PR에 대기 상태로 남습니다. CI 대기와 실행 종료 시 개발·리뷰 AI는 참여 이력으로만 남습니다. 연결된 PR의 현재 HEAD에서 CI가 실행 중이면 GitHub 캐릭터가 움직이고 ‘CI 실행 중’으로 표시합니다. 실제 작업 중인 열린 이슈에서는 자동 개발 실행이 `in_progress`이고 활성 Codex·Claude가 확인되지 않아도 GitHub 캐릭터가 움직이며, 이슈 마커의 접근성 이름과 상세에 ‘자동화 실행 중’을 표시합니다. 담당 AI가 확인되면 해당 AI가 움직이고, 동시에 실행되는 CI 표시는 유지됩니다. 모션 줄이기를 켜면 움직임 대신 ▶로 실행을 표시합니다. 이 자동 개발 표시는 이슈에만 적용하며, 대기·종료·건너뛴 실행이나 사람 확인 상태를 활성화하지 않습니다. 실행 중인 작업을 표시할 조건이 없으면 참여 기록이 있는 GitHub 캐릭터는 대기 상태로 남습니다. 이전 HEAD의 CI는 참여 이력으로만 표시합니다. 열린 이슈가 CI를 통과해 병합을 기다리면 ‘CI 성공’으로 표시합니다.

두 모드의 [상태 배지](world-map.md#작업과-모험가)는 일시정지(대기), 돋보기(프리뷰 승인 대기), 물음표(사람 조치 필요), 점선 원(확인 중)으로 구분합니다. ‘확인 중’은 조회 실패나 데이터 부족을 위한 종류로, 아직 실제 표시에 사용하지 않습니다. 배지는 항상 정적이며 툴팁·마커 접근성 이름·상세 팝업에는 단계 문구를 사용합니다.

열린 이슈에는 단계 사이의 짧은 공백에도 일시정지 배지를 표시합니다. 최근 10분에 갱신된 `ai:develop` 이슈의 Actions 조회가 성공하고 조회 범위에서 실행을 아직 관측하지 못하면 **실행 요청됨**, 리뷰 전 CI가 성공했지만 같은 실행의 리뷰가 시작되지 않았으면 **리뷰 대기**, 현재 HEAD가 CI를 통과해 병합을 기다리면 **머지 대기**입니다. 순차 개발 하위 이슈의 실행이 체크포인트 없이 성공 종료하면 **순서 대기**입니다. CI 실패 처리가 남았거나 재시도가 예약되면 **재시도 대기**, 현재 프리뷰 검사와 승인 안내가 모두 확인되기 전에는 **프리뷰 준비 중**, PR 병합 후 이슈가 열려 있으면 **이슈 종료 대기**를 표시합니다.

현재 작업이 취소되거나 시간 초과로 종료되면 물음표와 **취소됨**을 표시합니다. 개발·리뷰·수정 중인 기록을 남긴 채 실행이 끝나면 물음표와 **작업 종료 후 기록 없음**을 표시하지만, `merging`은 머지 단계로 유지합니다. `needs_human`, `ai:stop`, 확인된 실패의 물음표가 우선하며, 이전 실행·시도와 이전 PR HEAD의 결과는 현재 판정을 덮지 않습니다.

완료 워크플로가 실행 중이면 GitHub Actions 캐릭터를 활성화합니다. 독립 완료 실행은 워크플로 경로와 이슈 번호가 포함된 실행 제목, 또는 현재 작업 PR과 HEAD가 일치하는 연결 정보로 식별합니다. 최신 완료 실행이 실패하면 **완료 단계 실패**를 표시합니다. 이슈의 자동화 활성 표시와 단계 배지는 체크포인트의 PR 번호와 HEAD가 현재 작업 PR과 일치할 때 PR에도 표시합니다.

## 이슈 팝업의 서브 이슈

월드 모드와 간단 모드의 이슈 팝업은 지도에서 사라진 닫힌 자식도 포함해 GitHub에서 직접 연결한 서브 이슈의 상태와 링크를 보여 줍니다. 전체 목록을 확인했을 때만 완료 집계를 표시하며, 종료 사유가 `completed`인 항목만 완료로 셉니다. 목록이 비어 있다고 확인되면 섹션을 생략합니다. 기존 조회 결과를 우선 사용하며, 목록이 불완전하면 팝업을 열 때 나머지를 조회합니다. 조회가 일부만 성공해도 이미 확인한 링크는 남습니다. 초기 목록에 추가 페이지를 합칠 때 같은 URL은 최신 조회 내용으로 갱신합니다. 목록은 상태와 관계없이 이슈 번호의 숫자 오름차순으로 표시하며, 번호가 같으면 URL 문자열순으로 표시합니다.

## English

World and Simple modes use the same rules. An open issue or pull request shows the GitHub character when there is evidence that an associated development workflow started or finished, or that associated CI was recorded. An approval label, an unstarted development run, a skipped development run, or Codex or Claude reviews or commits alone do not show the GitHub character.

Structured GitHub Actions assignments take precedence. If an assignment is missing, the map uses the last explicit entry for the current phase only if the checkpoint matches the issue, run, and attempt and the comment was created at or after the attempt started. A marker without an attempt only matches the first attempt. Progress from a reused comment or a comment with no known creation time is used only as participation history.

The party is displayed in GitHub, developer, reviewer order. During review, only the reviewer is active and the developer remains visible at rest. During a review retry, confirmed development from an earlier bot run tied to the same work PR keeps the developer visible at rest on both the issue and the PR. While waiting for CI or after the run ends, developers and reviewers are shown only as participants. The GitHub character moves and shows the CI status while CI is running on the linked pull request’s current HEAD. On an open issue with active development work, the GitHub character also moves when the development run is `in_progress` but neither Codex nor Claude is confirmed active. The issue marker’s accessible name and the issue dialog show that automation is running. Once an AI is confirmed active, that character moves instead, without suppressing concurrent CI. Reduced motion uses ▶ instead of animation. The automation fallback is issue-only and does not activate queued, finished, skipped, or human-attention runs. Otherwise, the GitHub character stays at rest when participation was recorded. CI for an older HEAD counts only as history. An open issue that has passed CI and is ready to merge shows CI success.

Both modes use the same [status badges](world-map.md#작업과-모험가): pause for waiting, a magnifying glass for preview approval, a question mark for human action, and a dashed circle for an unverified status. The unverified badge is reserved for failed lookups or insufficient data and is not yet shown in live reports. Badges never animate. Tooltips, marker accessible names, and detail dialogs use the phase label.

Open issues also show a pause badge in the gaps between stages: execution requested but not observed, review pending after pre-review CI passes, merge pending after CI passes on the current HEAD, retry pending, preview preparation before both the check and approval notice are confirmed, and issue closure pending after the PR merges.

A current cancellation or timeout shows a question mark. So does a finished run that left an in-progress development, review, or revision checkpoint; `merging` remains a merge phase. Confirmed human intervention (`needs_human`, `ai:stop`, or a confirmed failure) takes priority. Older runs, attempts, and PR HEADs are history and do not override the current phase.

### Sub-issues in the issue dialog

The issue dialog in World and Simple modes shows the status and GitHub link for each directly linked sub-issue, including closed children that no longer appear on the map. The completion count appears only when the whole list is known, and counts only issues closed as `completed`. A confirmed empty list is hidden. The dialog uses existing results first, fetches missing pages on open, and keeps known links visible if a lookup is incomplete. When merging additional pages, it keeps the latest entry for each URL. The list is sorted by issue number in ascending numeric order regardless of status, with ties broken by URL.
