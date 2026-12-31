# 이슈 파티 표시 / Issue party display

월드·간단 모드의 범례는 파티장, 기획자, 개발자, 검토자, 검증자 순입니다. 각각 기존 GitHub, Gemini, Codex, Claude, Grok 그림과 크기를 재사용하며, 이 그림은 실제 공급자를 뜻하지 않습니다. 기획자는 범례에만 표시합니다. 지도도 같은 순서에서 확인된 역할만 표시합니다. 툴팁과 접근성 이름에 전체 역할명을 쓰고, 확인된 공급자와 모델은 이슈·PR 상세의 파티 목록에 표시합니다.

현재 실행 시도에서 확인된 역할만 움직입니다. 검토 중에는 개발자가 대기 상태로 남을 수 있고, 현재 PR HEAD에서 CI가 함께 실행되면 검증자도 활성화될 수 있습니다. 단계가 불명확하지만 실행이 확인되면 이슈의 파티장이 대신 움직일 수 있습니다. 모션 줄이기에서는 동작 대신 ▶를 표시합니다. 이전 HEAD의 CI와 종료된 실행은 참여 이력입니다. 부분 조회에서 현재 역할 활동을 확인할 수 없으면 참여만 남깁니다. 역할 목록이 없는 이전 스냅샷에서는 기존 참여 기록을 역할로 바꾸되, 단계명만으로 캐릭터를 활성화하지 않습니다. 이전 응답에 실제 CI 실행 근거가 있으면 검증자를 활성화합니다.

두 모드의 [상태 배지](world-map.md#작업과-모험가)는 몬스터 그림 우측 상단에 고정하며, 시계(정상 대기), 체크 원(이슈 종료 대기), 일시정지(요청된 중단), 새로고침(재시도 대기), 경고 삼각형(한도·시간 초과로 인한 중단), 물음표(사람 조치 필요), 점선 원(확인 중)으로 구분합니다. ‘확인 중’ 상태에서는 직전 확인 상태를 상세에 남기고 캐릭터의 활성 표시를 끕니다. 배지는 항상 정적이며 툴팁·마커 접근성 이름·상세 팝업에는 단계 문구를 사용합니다.

상태 배지는 원인이 있는 대상에만 표시하며, PR이 연결됐다는 이유만으로 같은 배지를 이슈와 PR 양쪽에 표시하지 않습니다. 이슈에는 이슈 자체의 상태를 표시합니다. 최근 10분에 갱신된 `ai:develop` 이슈의 Actions 조회가 성공하고 조회 범위에서 실행을 아직 관측하지 못하면 **실행 요청됨**, 개발 실행이 대기열에 있으면 실행 대기 또는 재시도 대기, 순차 개발 하위 이슈의 실행이 체크포인트 없이 성공 종료하면 **순서 대기**, 최신 유효 기록이 `waiting_dependency`이고 해당 개발 실행이 성공 종료하면 회색 시계와 **선행 작업 대기**, PR 병합 후 이슈가 열려 있으면 **이슈 종료 대기**입니다. CI 실행 대기, **리뷰 대기**, **머지 대기**, **재시도 대기**, **프리뷰 준비 중**, 프리뷰 승인 대기와 현재 HEAD의 CI 실패는 [해당 PR](pr-party.md#상태-배지의-귀속)에만 표시하고, 이슈에는 일시정지나 물음표를 중복 표시하지 않습니다.

현재 개발 실행이 취소되면 물음표와 **취소됨**을, 시간 초과로 종료되면 주황색 경고 삼각형과 **시간 초과**를 표시합니다. 상태 기록의 `reasonCode`가 [한도 사유](development.md#상태-기록-공통-필드)이면 `needs_human`·`failed`도 물음표 대신 경고 삼각형과 그 사유(예: **모델 요청 크기 상한 도달**)를 표시합니다. 사유 코드가 없거나 목록에 없으면 물음표를 유지합니다. 개발·리뷰·수정 중인 기록을 남긴 채 실행이 끝나면 물음표와 **작업 종료 후 기록 없음**을 표시하지만, `merging`은 머지 단계로 유지합니다. 개발 실행의 실패와 PR 단계로 기록되지 않은 `needs_human`·`failed`는 이슈에 표시하며 위 단계 문구보다 우선합니다. 최신 기록이나 실행에 미해결 원인이 있으면 `ai:stop` 라벨이 있어도 그 원인을 표시합니다. 별도 원인 없는 수동 중단이나 `stop_requested`는 일시정지입니다. 상태 기록이 현재 PR 번호와 HEAD를 가리키고 `phase`가 `ci`·`ci_repair`·`review`·`revision`이거나 `reasonCode`가 CI 사유이면 그 중단은 PR에만 표시합니다. 근거가 부족하면 이슈의 기존 표시를 유지합니다. 이슈 자체의 중단과 PR의 상태가 함께 있으면 각각 표시합니다. 이전 실행·시도와 이전 PR HEAD의 결과는 현재 판정을 덮지 않습니다.

완료 워크플로가 실행 중이면 파티장을 활성화합니다. 독립 완료 실행은 워크플로 경로와 이슈 번호가 포함된 실행 제목, 또는 현재 작업 PR과 HEAD가 일치하는 연결 정보로 식별합니다. 최신 완료 실행이 실패하면 이슈에 **완료 단계 실패**를 표시합니다. 이슈의 자동화 활성 표시는 체크포인트의 PR 번호와 HEAD가 현재 작업 PR과 일치할 때 PR에도 표시합니다.

## 이슈 팝업의 서브 이슈

월드 모드와 간단 모드의 이슈 팝업은 지도에서 사라진 닫힌 자식도 포함해 GitHub에서 직접 연결한 서브 이슈의 상태와 링크를 보여 줍니다. 전체 목록을 확인했을 때만 완료 집계를 표시하며, 종료 사유가 `completed`인 항목만 완료로 셉니다. 목록이 비어 있다고 확인되면 섹션을 생략합니다. 기존 조회 결과를 우선 사용하며, 목록이 불완전하면 팝업을 열 때 나머지를 조회합니다. 조회가 일부만 성공해도 이미 확인한 링크는 남습니다. 초기 목록에 추가 페이지를 합칠 때 같은 URL은 최신 조회 내용으로 갱신합니다. 목록은 상태와 관계없이 이슈 번호의 숫자 오름차순으로 표시하며, 번호가 같으면 URL 문자열순으로 표시합니다.

## English

The World and Simple legends list Party Leader, Planner, Developer, Reviewer, and Validator, in that order. They reuse the existing GitHub, Gemini, Codex, Claude, and Grok graphics at the same sizes. The graphics identify roles, not actual providers. The Planner is legend-only; the map lists confirmed roles in the same order. Tooltips and accessible names use full role names, while the issue and PR dialogs list confirmed providers and models.

Only roles confirmed active in the current attempt animate. A developer can stay at rest during review, and a validator can be active at the same time if CI is running on the current PR HEAD. If a run is confirmed but its phase is unknown, the issue can show the party leader working instead. Reduced motion uses ▶ in place of movement. Older HEADs and finished runs count as participation, not activity. Partial lookups retain participation without claiming unconfirmed activity. Older snapshots without role lists use their existing participation records, but a stage label alone does not activate a character.

Both modes use the same [status badges](world-map.md#작업과-모험가): pause for waiting, a magnifying glass for preview approval, a question mark for human action, and a dashed circle for an unverified status. The unverified badge is reserved for failed lookups or insufficient data and is not yet shown in live reports. Badges never animate. Tooltips, marker accessible names, and detail dialogs use the phase label.

Open issues also show a pause badge in the gaps between stages: execution requested but not observed, review pending after pre-review CI passes, merge pending after CI passes on the current HEAD, retry pending, preview preparation before both the check and approval notice are confirmed, and issue closure pending after the PR merges. An open issue shows a gray clock for **Waiting for predecessor work** when its latest valid state record is `waiting_dependency` and the development run that wrote it succeeded.

A current cancellation shows a question mark; a timeout or confirmed automation limit shows an orange warning. A finished run that left an in-progress development, review, or revision checkpoint shows a question mark; `merging` remains a merge phase. A current unresolved cause takes precedence over the `ai:stop` label. A manual hold without another unresolved cause, or a confirmed `stop_requested` record, shows a pause. Resolved errors from older runs, attempts, or PR HEADs do not become the cause of a new manual hold.

### Sub-issues in the issue dialog

The issue dialog in World and Simple modes shows the status and GitHub link for each directly linked sub-issue, including closed children that no longer appear on the map. The completion count appears only when the whole list is known, and counts only issues closed as `completed`. A confirmed empty list is hidden. The dialog uses existing results first, fetches missing pages on open, and keeps known links visible if a lookup is incomplete. When merging additional pages, it keeps the latest entry for each URL. The list is sorted by issue number in ascending numeric order regardless of status, with ties broken by URL.
