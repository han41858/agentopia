# PR 파티 / PR parties

열리거나 병합된 PR의 커밋 표본에서 메시지 끝에 있는 `Co-authored-by` 트레일러가 `Codex <noreply@openai.com>` 또는 `Claude <noreply@anthropic.com>`와 일치하면 개발 참여로 표시합니다. 인증 조회에서 받은 신뢰할 수 있는 봇의 제출 리뷰와 기존 검증을 통과한 워크플로 리뷰 기록은 리뷰 참여로 표시합니다. 이전 커밋의 리뷰는 새 HEAD에 대한 승인이 아닙니다. 일반 댓글이나 리뷰 요청으로는 역할을 추가하지 않습니다.

두 지도 모드 모두 `partyRoles`에서 확인된 파티장·개발자·검토자·검증자를 역할당 한 번 표시합니다. 같은 공급자가 여러 역할을 맡을 수 있으며, 공급자와 모델은 상세에 표시합니다. 커밋과 제출 리뷰는 참여 이력이며 현재 실행의 근거가 확인될 때만 역할을 활성화합니다. 캐릭터가 없다는 것은 기존 조회 범위에서 역할을 확인하지 못했다는 뜻입니다. 이전·부분 스냅샷 처리는 [이슈 파티](issue-party.md)와 같습니다.

열린 PR의 현재 HEAD에서 최신 시도의 CI가 실행 중임을 확인하면 검증자를 활성화합니다. 연결된 이슈의 대기·중단·종료와 PR의 배지는 이 판정을 바꾸지 않습니다. 상태 기록이나 리뷰 조회가 실패해도 현재 PR과 CI 근거를 확인했다면 검증자를 표시합니다. PR 귀속이나 현재 CI 실행이 불명확하면 이전 활동을 이어받지 않습니다.

## 상태 배지의 귀속

PR 시설에는 그 PR에서 생긴 상태만 표시합니다. CI 실행 대기, 리뷰 대기, 머지 대기, 재시도 대기, 프리뷰 준비 중, 프리뷰 승인 대기, 현재 HEAD CI의 취소·시간 초과, 자동 수정 중, 그리고 상태 기록이 이 PR 번호와 HEAD 및 PR 단계(`ci`, `ci_repair`, `review`, `revision`)나 CI 사유를 가리키는 사람 확인·실패가 해당합니다. 연결된 이슈의 `ai:stop`, 개발 실행 실패, 완료 단계 실패 등 이슈 자체의 상태는 PR에 복제하지 않습니다. 이슈에 PR이 여러 개면 기록된 PR 번호와 HEAD가 일치하는 PR에만 표시합니다.

공통 엔진 v3의 프리뷰 승인 대기는 신뢰된 이슈 체크포인트의 `waiting_merge`, `preview`, `waiting_preview` 조합과 성공한 실행 시도, 현재 PR·HEAD, 체크포인트에 게시된 Vercel 링크가 일치할 때 표시합니다. 현재 HEAD의 준비 근거가 확인되지 않으면 준비 중 배지를 표시하지 않습니다. 이전 엔진의 PR 알림과 상태 검사 조회는 기존대로 유지합니다.

열린 PR의 현재 HEAD에서 최신 CI가 실패로 끝났고 자동 개발 실행이 대기 중이거나 진행 중이지 않으면 **CI 실패**로 표시합니다. 이슈에 연결되지 않은 PR에도 적용합니다. 재시도 대기나 사람 확인 같은 구체적인 단계 문구와 사유는 툴팁·접근성 이름·상세에 함께 남고, 배지는 붉은 X 원으로 표시합니다. 재시도 실행이 예약됐거나 진행 중이면 X 대신 새로고침 그림의 재시도 대기 또는 기존 활성 표시를 사용합니다. 배지는 시설 그림 우측 상단에 고정하며 그림과 색의 전체 구분은 [월드맵 문서](world-map.md#작업과-모험가)를 따릅니다. 같은 HEAD의 새 CI가 성공하거나 다시 실행 중이거나, HEAD가 바뀌거나, 이 PR을 대상으로 하는 자동 수정·재시도가 시작되면 CI 실패 표시를 해제합니다. 실행이 PR을 명시하면 PR 번호와 HEAD가 모두 일치할 때만 복구로 보고, 이슈 번호만 있는 실행은 그 이슈의 현재 작업 PR이거나 열린 PR이 하나일 때만 해당 PR의 복구로 봅니다. 취소·시간 초과는 CI 실패로 보지 않고 각각 물음표의 **취소됨**, 주황색 경고 삼각형의 **시간 초과**로 표시하며, 이슈에 연결되지 않은 PR에도 적용합니다. 한도 사유로 멈춘 PR도 경고 삼각형으로 표시하되, 복구되지 않은 CI 실패가 함께 있으면 X 원을 우선하고 사유는 툴팁·상세에 남깁니다.

## English

For open or merged PRs, the commit sample attributes development to Codex or Claude when a trailing `Co-authored-by` entry matches the identity listed above. Submitted reviews by trusted bots from authenticated lookups and workflow review records that pass existing checks count as review participation. A review of an earlier commit does not approve the current HEAD. Ordinary comments and review requests do not add roles.

Both map modes show each confirmed role once using `partyRoles`. A provider can fill multiple roles; the details list confirmed providers and models. Commits and submitted reviews record participation, not activity. A missing character means the role was not confirmed within the existing lookup window. Older and partial snapshots follow the same rules as [issue parties](issue-party.md).

For v3, preview approval requires a trusted issue checkpoint for a successful run attempt, the current PR and HEAD, and its published Vercel link. The preparing badge requires observed preparation evidence for the current HEAD. Older engines keep their existing PR notice and status check flow.

A PR shows only the states that arise on that PR: waiting for CI, review, merge, retry or preview, a cancelled or timed-out CI of the current HEAD, an automatic repair, and a stop or failure whose state record names this PR, its HEAD and a PR phase or a CI reason. States of the linked issue itself are not copied to the PR. When the latest CI of the current HEAD of an open PR failed and no automation run is queued or running, the PR shows **CI 실패**, also for a PR without an issue; the more specific stage wording and reason stay in the tooltip, accessible name and details. A newer passing or running CI, a new HEAD, or a started repair clears it.
