"""Publish PR-visible history from the current trusted issue checkpoint."""
import os
from pathlib import Path
import sys
import re
import issue_journal as journal
from issue_journal import repo
ROOT = f"https://github.com/{journal.REPO}"
BOT = "github-actions[bot]"


def pr_body(body, number, issue):
    visible = body.rsplit("<!-- agentopia-ai-state:", 1)[0].strip()
    header, divider, history = visible.partition("\n\n**진행 기록**\n")
    if not divider:
        return None
    link = f"[PR #{number}]({ROOT}/pull/{number})"
    lines = [history.splitlines()[0], ""] if history.startswith("이전 기록 일부 생략 · ") else []
    section = None
    for line in history.splitlines():
        if line.startswith("### "):
            section = line
        elif line.startswith("- ") and link in line:
            if section:
                lines.append(section)
                section = None
            lines.append(line)
    if not any(line.startswith("- ") for line in lines):
        return None
    marker = f"<!-- agentopia-pr-progress:{issue} -->"
    return header.replace(link, f"[이슈 #{issue}]({ROOT}/issues/{issue})") + divider + "\n".join(lines) + "\n\n" + marker


def resolve_merge_issue(number, *, pull=None):
    if pull is None:
        pull = repo(f"pulls/{number}")
    markers = set(re.findall(r"(?m)^<!-- agentopia-ai-issue:([1-9][0-9]*) -->$", pull.get("body") or ""))
    if not markers:
        comments = repo(f"issues/{number}/comments?per_page=100", pages=True)
        for comment in comments:
            if comment["user"]["login"] == BOT:
                match = re.search(r"<!-- agentopia-pr-progress:([1-9][0-9]*) -->$", comment["body"])
                if match:
                    markers.add(match[1])
    return int(markers.pop()) if len(markers) == 1 else None


def merged_progress_target(number):
    if type(number) is not int or number <= 0:
        return None
    pull = repo(f"pulls/{number}")
    base = pull.get("base") or {}
    head = pull.get("head") or {}
    if (
        not pull.get("merged_at")
        or base.get("ref") not in {"main", "dev"}
        or (base.get("repo") or {}).get("full_name") != journal.REPO
        or (head.get("repo") or {}).get("full_name") != journal.REPO
    ):
        return None
    issue = resolve_merge_issue(number, pull=pull)
    if issue is None:
        return None
    _, state = journal.checkpoint(issue)
    if not state or state.get("pullNumber") != number:
        return None
    return issue


def record_unplanned(issue, state, source):
    # Only an explicit standalone reference in the source issue declares a successor.
    successors = set(re.findall(r"(?im)^Superseded by #([1-9][0-9]*)[ \t]*\r?$", source.get("body") or ""))
    status = "closed_unplanned"
    reason = "계획 없음으로 종료"
    key = status
    if len(successors) == 1:
        successor = int(successors.pop())
        if successor != issue and "pull_request" not in repo(f"issues/{successor}"):
            status = "superseded"
            reason = f"요구사항 변경으로 종료 · 후속 #{successor}"
            key = f"superseded:{successor}"
    journal.record_event(issue, state, state.get("pullNumber"), key, reason, status=status, kind="closed")


def reconcile_lifecycle(issue, state, merged_pull):
    number = state.get("pullNumber")
    if type(number) is not int or number <= 0:
        number = None
    if merged_pull is not None and merged_pull != number:
        return False
    source = repo(f"issues/{issue}")
    if source["state"] == "open":
        if state.get("status") == "reopened":
            return True  # A retry can still finish synchronizing the PR mirror.
        if state.get("status") != "merged":
            return False
        previous = state.get("outcome")
        text = f"이슈 #{issue} 다시 열림"
        if previous:
            text += f" · 이전 {journal.outcome_text(previous)}"
        journal.record_event(issue, state, number, f"reopened:{source['updated_at']}",
                             text, status="reopened", kind="reopened")
        return True
    if merged_pull is None and source.get("state_reason") == "not_planned":
        record_unplanned(issue, state, source)
        return True
    if source.get("state_reason") != "completed" or not number:
        return False
    if state.get("status") == "merged":
        return True  # The automatic completion path already wrote the issue journal.
    pull = repo(f"pulls/{number}")
    base = pull["base"]
    if (not pull.get("merged_at") or base.get("ref") not in {"main", "dev"}
            or (base.get("repo") or {}).get("full_name") != journal.REPO):
        return False
    current = repo(f"issues/{issue}")
    if (current["state"] != "closed" or current.get("state_reason") != "completed"
            or not current.get("closed_at")):
        return False
    comment, _ = journal.checkpoint(issue)
    outcome = journal.classify_completion(issue, number, pull, comment["body"], automatic_merge=False)
    journal.record_event(issue, state, number, f"manual-completion:{number}:{current['closed_at']}",
                         f"PR #{number} 수동 머지 · 이슈 #{issue} 해결 완료 · {journal.outcome_text(outcome)}",
                         status="merged", event_head=pull["head"]["sha"], kind="manual_merge", outcome=outcome)
    return True


def sync(issue, *, lifecycle=False, merged_pull=None):
    comment, state = journal.checkpoint(issue)
    if not state or state.get("issue") != issue:
        return
    if lifecycle:
        if not reconcile_lifecycle(issue, state, merged_pull):
            return
        comment, state = journal.checkpoint(issue)
    number = state.get("pullNumber")
    if not number:
        return
    body = pr_body(comment["body"], number, issue)
    if not body:
        return
    marker = f"<!-- agentopia-pr-progress:{issue} -->"
    comments = repo(f"issues/{number}/comments?per_page=100", pages=True)
    own = next((entry for entry in comments if entry["user"]["login"] == BOT and entry["body"].endswith(marker)), None)
    if own is None:
        repo(f"issues/{number}/comments", method="POST", body=body)
    elif own["body"] != body:
        repo(f"issues/comments/{own['id']}", method="PATCH", body=body)


if __name__ == "__main__":
    pull = int(os.environ["AI_PULL"]) if os.environ.get("AI_PULL") else None
    if sys.argv[1:] == ["--resolve-merge-issue"]:
        issue = merged_progress_target(pull)
        if issue:
            with Path(os.environ["GITHUB_OUTPUT"]).open("a", encoding="utf8") as output:
                print(f"issue={issue}\npull={pull}", file=output)
    else:
        sync(int(os.environ["AI_ISSUE"]), lifecycle=os.environ.get("AI_CLOSURE") == "1", merged_pull=pull)
