"""Report a failed development step without fabricating a recovery checkpoint."""
import os
import re

from issue_journal import REPO, checkpoint, repo

STAGES = {
    "sequence": "순차 개발 예약 확인",
    "policy": "AI 실행 환경의 브랜치 정책 확인",
    "node": "Node.js 환경 설정",
    "dependencies": "의존성 설치",
    "review": "초안 PR 개발 및 리뷰",
}


def report(issue, run_id, attempt, stage, http_status):
    target = repo(f"issues/{issue}")
    if target.get("pull_request") or target.get("state") != "open":
        return
    _, state = checkpoint(int(issue))
    if (state and str(state.get("runId")) == run_id
            and str(state.get("attempt")) == attempt
            and state.get("status") in {"failed", "needs_human"}):
        return

    path = f"issues/{issue}/comments"
    marker = f"<!-- agentopia-development-failure:{run_id}:{attempt} -->"
    comments = repo(f"{path}?per_page=100", pages=True)
    if any(comment["user"]["login"] == "github-actions[bot]"
           and comment["body"].endswith(marker) for comment in comments):
        return

    detail = (f"GitHub API 요청이 HTTP {http_status}로 실패했습니다."
              if stage == "review" and re.fullmatch(r"[45][0-9]{2}", http_status)
              else "실패 단계에서 구체적인 원인을 확인하지 못했습니다.")
    link = f"https://github.com/{REPO}/actions/runs/{run_id}/attempts/{attempt}"
    repo(path, method="POST", body=(
        f"**AI 자동 개발 실패** · {STAGES[stage]}\n\n"
        f"{detail} [Actions 실행 기록]({link})\n\n{marker}"
    ))


if __name__ == "__main__":
    values = [os.environ.get(name, "") for name in
              ("AI_ISSUE", "GITHUB_RUN_ID", "GITHUB_RUN_ATTEMPT")]
    stage = os.environ.get("AI_FAILED_STAGE")
    if (os.environ.get("GITHUB_REPOSITORY") == REPO and stage in STAGES
            and all(re.fullmatch(r"[1-9][0-9]*", value) for value in values)):
        report(*values, stage, os.environ.get("AI_GITHUB_STATUS", ""))
