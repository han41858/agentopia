"""GitHub access and trusted automation progress comments."""
import base64
from collections import Counter
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess

REPO = "han41858/agentopia"


class GitHubError(RuntimeError):
    """A GitHub API request failed."""


# GitHub errors can echo user-controlled values. Only publish known phrases.
GITHUB_ERROR_MESSAGES = (
    "Bad credentials",
    "Resource not accessible by integration",
    "Resource not accessible by personal access token",
    "You have exceeded a secondary rate limit",
    "API rate limit exceeded",
    "Protected branch update failed",
    "Repository rule violations found",
    "Pull Request is still a draft",
    "Merge not allowed",
    "Pull Request is not mergeable",
    "Head branch was modified",
    "Not Found",
)


def github_error_message(stdout, stderr):
    try:
        payload = json.loads(stdout)
    except ValueError:
        payload = {}
    message = payload.get("message") if isinstance(payload, dict) else None
    candidates = [message] if isinstance(message, str) else []
    candidates.extend(line.removeprefix("gh: ") for line in stderr.splitlines()
                      if line.startswith("gh: "))
    for candidate in candidates:
        for known in GITHUB_ERROR_MESSAGES:
            if re.match(re.escape(known) + r"(?:[. (:]|$)", candidate, flags=re.IGNORECASE):
                return known
    return ""


def api(path, *, publisher=False, pages=False, method="GET", **fields):
    env = os.environ.copy()
    if publisher:
        env["GH_TOKEN"] = env["AI_AUTOMATION_TOKEN"]
    args = ["gh", "api", "--method", method, path]
    if pages:
        args += ["--paginate", "--jq", ".[] | @json"]
    for key, value in fields.items():
        args += ["-f", f"{key}={value}"]
    response = subprocess.run(args, env=env, capture_output=True, text=True)
    if response.returncode:
        status = re.search(r"HTTP [0-9]{3}", response.stderr)
        reason = status[0] if status else f"gh exit {response.returncode}"
        message = github_error_message(response.stdout, response.stderr)
        detail = f" · {message}" if message else ""
        raise GitHubError(f"GitHub {method} {path.partition('?')[0]}: {reason}{detail}")
    if pages:
        return [json.loads(line) for line in response.stdout.splitlines() if line]
    return json.loads(response.stdout)


def repo(path, **options):
    return api(f"repos/{REPO}/{path}", **options)


def checkpoint(issue):
    comments = repo(f"issues/{issue}/comments?per_page=100", pages=True)
    for comment in reversed(comments):
        if comment["user"]["login"] != "github-actions[bot]":
            continue
        marker = re.search(r"<!-- agentopia-ai-state:([A-Za-z0-9+/=]+) -->$", comment["body"])
        if marker:
            state = json.loads(base64.b64decode(marker[1]))
            if ("engine" in state or "signature" in state) and (state.get("common") or {}).get("issue") == issue:
                # The legacy writer must never fall back to an older checkpoint after v2 owns the issue.
                return None, None
            if state.get("issue") == issue:
                return comment, state
    return None, None


# Ordered by the common v2 policy when both approvals are present.
DEVELOPMENT_LABELS = ("ai:develop", "ai:develop:claude")


def selected_development_label(labels):
    return next((label for label in DEVELOPMENT_LABELS if label in labels), None)


OUTCOMES = {"autonomous": "무개입 완료", "resumed": "재개 후 자동 완료", "manual": "수동 완료",
            "unclassified": "판정 불가"}
ACTIONS_GIT = ("github-actions[bot]", "41898282+github-actions[bot]@users.noreply.github.com")
# Untyped events written before type codes, recognized by their fixed text.
LEGACY_EVENTS = {"수동 재개 요청과 게시 상태를 확인했습니다.": "manual_resume", " 수동 머지 · 이슈 #": "manual_merge"}


def event_id(key):
    """The hidden event key journal.mjs writes for this event key."""
    return hashlib.sha256(str(key).encode()).hexdigest()[:24]


def event_counts(body):
    """Count event types in a progress comment, including omitted and reduced runs."""
    counts = Counter()
    stored = r"<!-- (?:omitted:\d+-\d+|history-full):([a-z_=0-9,]*) -->"
    for omitted in re.finditer(stored, body):
        for pair in filter(None, omitted[1].split(",")):
            kind, _, count = pair.partition("=")
            counts[kind] += int(count)
    for line in body.splitlines():
        for event in re.finditer(r"<!-- event:[a-f0-9]{24}(?::([a-z_]+))? -->", line):
            kind = event[1] or next((kind for text, kind in LEGACY_EVENTS.items() if text in line), "other")
            counts[kind] += 1
    return counts


def automation_commit(commit, issue):
    """Whether a PR commit was written by the development automation for this issue."""
    data = commit["commit"]
    if f"<!-- agentopia-ai-issue:{issue} -->" not in data["message"].splitlines():
        return False
    author = (data["author"]["name"], data["author"]["email"])
    committer = (data["committer"]["name"], data["committer"]["email"])
    parents = len(commit.get("parents") or [])
    # The automation publishes edits with createCommitOnBranch, which GitHub commits and signs.
    if (committer == ("GitHub", "noreply@github.com") and parents == 1
            and (data.get("verification") or {}).get("verified")):
        return True
    # The earlier in-repo engine merged the latest integration branch locally with the Actions bot identity.
    return (author == committer == ACTIONS_GIT and parents == 2
            and data["message"].startswith(("main 기준 갱신\n", "dev 기준 갱신\n")))


def completion_outcome(issue, number, pull, body, *, automatic_merge):
    """Classify a confirmed merge from journal events, work branch commits and the merge path."""
    commits = repo(f"pulls/{number}/commits?per_page=100", pages=True)
    # Chat-session commits pushed with the owner's account are outside the automation.
    external = sum(not automation_commit(commit, issue) for commit in commits)
    counts = event_counts(body)
    merged_by = (pull.get("merged_by") or {}).get("login")
    author = (pull.get("user") or {}).get("login")
    # The automation merges with the publishing token, which may be the owner's account.
    manual_merge = (not automatic_merge or counts["manual_merge"] > 0
                    or bool(merged_by and author and merged_by != author))
    resumes = counts["manual_resume"]
    result = "manual" if external or manual_merge else "resumed" if resumes else "autonomous"
    return {"result": result, "pullNumber": number, "manualResumes": resumes,
            "externalCommits": external, "manualMerge": manual_merge, "mergedBy": merged_by}


def classify_completion(issue, number, pull, body, *, automatic_merge):
    """Classify without blocking the completion record when the evidence cannot be read."""
    try:
        return completion_outcome(issue, number, pull, body, automatic_merge=automatic_merge)
    except (GitHubError, KeyError, TypeError, ValueError) as error:
        reason = str(error) if isinstance(error, GitHubError) else f"{type(error).__name__} in PR data"
        return {"result": "unclassified", "pullNumber": number, "reason": reason[:200]}


def outcome_text(outcome):
    if outcome["result"] == "unclassified":
        return f"결과: {OUTCOMES['unclassified']} ({outcome['reason']})"
    details = []
    if outcome["manualResumes"]:
        details.append(f"수동 재개 {outcome['manualResumes']}")
    if outcome["externalCommits"]:
        details.append(f"자동화 외 커밋 {outcome['externalCommits']}")
    if outcome["manualMerge"]:
        details.append("수동 머지")
    suffix = f" ({' · '.join(details)})" if details else ""
    return f"결과: {OUTCOMES[outcome['result']]}{suffix}"


def record_event(issue, reviewed, number, key, text, *, ci=None, status=None, event_head=None, kind=None,
                 outcome=None):
    # kind is the event type code stored in the hidden event marker (see journal.mjs eventTypes).
    comment, latest = checkpoint(issue)
    if not latest:
        raise RuntimeError("Cannot find the trusted issue progress comment.")
    state = latest
    if status and latest == reviewed:
        phase = {"merged": "완료", "reopened": "재오픈"}.get(status, "완료 확인")
        state = dict(latest, status=status, phase=phase, reason=text)
        if status in {"merged", "reopened"}:
            state.pop("failureCode", None)
            state.pop("detail", None)
        # A changed or withdrawn classification stays in the checkpoint as history.
        previous = latest.get("outcome")
        if previous and (status == "reopened" or (outcome and outcome != previous)):
            state["outcomeHistory"] = [*latest.get("outcomeHistory", []), previous]
            state.pop("outcome")
        if outcome:
            state["outcome"] = outcome
    payload = {"repository": REPO, "body": comment["body"], "previousAt": comment.get("updated_at"), "state": state,
               "eventState": dict(reviewed, pullNumber=number, head=event_head or reviewed.get("head")),
               "event": {"key": key, "text": text, "ci": ci, "type": kind}}
    script = Path(__file__).with_name("ai-development") / "journal.mjs"
    body = subprocess.run(["node", str(script)], input=json.dumps(payload), text=True,
                          capture_output=True, check=True).stdout
    if body != comment["body"]:
        repo(f"issues/comments/{comment['id']}", method="PATCH", body=body)
