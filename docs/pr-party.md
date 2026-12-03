# PR 파티 / PR parties

열린 PR의 커밋 표본에서 메시지 끝에 있는 `Co-authored-by` 트레일러가 `Codex <noreply@openai.com>` 또는 `Claude <noreply@anthropic.com>`와 일치하면 개발 참여로 표시합니다. 인증 조회에서 받은 신뢰할 수 있는 봇의 제출 리뷰와 기존 검증을 통과한 워크플로 리뷰 기록은 리뷰 참여로 표시합니다. 이전 커밋의 리뷰는 새 HEAD에 대한 승인이 아닙니다. 일반 댓글이나 리뷰 요청으로는 역할을 추가하지 않습니다.

한 AI가 두 역할을 맡아도 캐릭터는 하나입니다. 커밋과 제출 리뷰는 참여 이력이므로, 작업 중 표시는 기존 워크플로 근거가 있을 때만 나타납니다. 기존 조회 범위 안에서 확인된 이력만 표시하므로 캐릭터가 없다고 해서 참여하지 않았다는 뜻은 아닙니다.

## English

For open PRs, the commit sample attributes development to Codex or Claude when a trailing `Co-authored-by` entry matches the identity listed above. Submitted reviews by trusted bots from authenticated lookups and workflow review records that pass existing checks count as review participation. A review of an earlier commit does not approve the current HEAD. Ordinary comments and review requests do not add roles.

Each AI appears once, even when it has both roles. Commits and submitted reviews record past participation; only existing workflow evidence can mark a character as working. A missing character means no evidence was found within the existing lookup window, not that the AI never participated.
