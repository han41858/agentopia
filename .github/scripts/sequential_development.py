"""Coordinate opted-in, directly linked GitHub sub-issues on main."""
import base64
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
from urllib.parse import urlencode, quote

from issue_journal import DEVELOPMENT_LABELS, selected_development_label, REPO, checkpoint, repo

SEQUENTIAL = "ai:sequential"
DEVELOPERS = set(DEVELOPMENT_LABELS)
REPOSITORY_URL = f"https://api.github.com/repos/{REPO}"
MARKER = re.compile(r"<!-- agentopia-sequence:([A-Za-z0-9+/=]+) -->$")
WRITE = {"admin", "maintain", "write"}


class Hold(ValueError):
    """A managed sequence requires operator attention."""


def labels(issue):
    return {label["name"] for label in issue["labels"]}


def read_repo(path, **options):
    for attempt in range(3):
        try:
            return repo(path, **options)
        except RuntimeError as error:
            if attempt == 2 or not re.search(r": HTTP 5[0-9]{2}$", str(error)):
                raise
            time.sleep(attempt + 1)


def missing_ok(path):
    try:
        return read_repo(path)
    except RuntimeError as error:
        if str(error).endswith(": HTTP 404"):
            return None
        raise


def parent_of(number):
    return missing_ok(f"issues/{number}/parent")


def can_write(login):
    if not login or login.endswith("[bot]"):
        return False
    access = missing_ok(f"collaborators/{quote(login, safe='')}/permission")
    return bool(access and access.get("permission") in WRITE)


def authorized_label(number, label):
    events = read_repo(f"issues/{number}/events?per_page=100", pages=True)
    for event in reversed(events):
        if (event.get("event") in {"labeled", "unlabeled"}
                and (event.get("label") or {}).get("name") == label):
            return event["event"] == "labeled" and can_write((event.get("actor") or {}).get("login"))
    return False


def read_sequence(number):
    matches = []
    for comment in read_repo(f"issues/{number}/comments?per_page=100", pages=True):
        if comment["user"]["login"] != "github-actions[bot]":
            continue
        if match := MARKER.search(comment["body"]):
            state = json.loads(base64.b64decode(match[1]))
            if state.get("version") == 1 and state.get("parent") == number:
                matches.append((comment, state))
    if len(matches) > 1:
        raise Hold("순차 진행 댓글이 중복되었습니다. 댓글과 실행 상태를 확인하세요.")
    return matches[0] if matches else (None, None)


def save_sequence(number, comment, state, status, message):
    updated = dict(state, status=status, message=message)
    marker = base64.b64encode(json.dumps(updated, separators=(",", ":")).encode()).decode()
    body = f"**순차 개발 · {status}**\n\n{message}\n\n<!-- agentopia-sequence:{marker} -->"
    if comment and comment["body"] == body:
        return
    if comment:
        repo(f"issues/comments/{comment['id']}", method="PATCH", body=body)
    else:
        repo(f"issues/{number}/comments", method="POST", body=body)


def plan_for(parent):
    number = parent["number"]
    children = read_repo(f"issues/{number}/sub_issues?per_page=100", pages=True)
    if not children or len(children) != (parent.get("sub_issues_summary") or {}).get("total"):
        raise Hold("GitHub에 직접 연결된 서브 이슈 목록을 확인할 수 없습니다.")
    ids = [child["number"] for child in children]
    if len(set(ids)) != len(ids) or any(
        child.get("repository_url") != REPOSITORY_URL or "pull_request" in child for child in children
    ):
        raise Hold("직접 연결된 같은 저장소의 서브 이슈만 순차 실행할 수 있습니다.")
    seen = set()
    plan = []
    for child in children:
        child_number = child["number"]
        if (child.get("sub_issues_summary") or {}).get("total") != 0 or SEQUENTIAL in labels(child):
            raise Hold(f"서브 이슈 #{child_number}의 중첩 조율을 확인하세요.")
        dependencies = read_repo(f"issues/{child_number}/dependencies/blocked_by?per_page=100", pages=True)
        if any(dep.get("repository_url") != REPOSITORY_URL or dep["number"] not in seen
               for dep in dependencies):
            raise Hold(f"서브 이슈 #{child_number}의 선행 관계가 직접 서브 이슈 순서와 맞지 않습니다.")
        plan.append([child_number, sorted(dep["number"] for dep in dependencies)])
        seen.add(child_number)
    return plan, children


def verified_human_review(pr, head):
    author = ((pr.get("user") or {}).get("login") or "").lower()
    latest = {}
    reviews = read_repo(f"pulls/{pr['number']}/reviews?per_page=100", pages=True)
    for review in reviews:
        user = review.get("user") or {}
        login = user.get("login") or ""
        state = review.get("state")
        if (not login or login.lower() == author or user.get("type") != "User"
                or state not in {"APPROVED", "CHANGES_REQUESTED", "DISMISSED"}):
            continue
        latest[login.lower()] = review
    authorized = [
        review for review in latest.values()
        if review.get("commit_id") == head and can_write(review["user"]["login"])
    ]
    return (any(review["state"] == "APPROVED" for review in authorized)
            and not any(review["state"] == "CHANGES_REQUESTED" for review in authorized))


def verified_operator_command(pull_number, head):
    comments = read_repo(f"issues/{pull_number}/comments?per_page=100", pages=True)
    for comment in reversed(comments):
        user = comment.get("user") or {}
        match = re.fullmatch(
            r"agentopia-(approve|revoke)-head: ([a-f0-9]{40})",
            (comment.get("body") or "").strip(),
        )
        if (match and match[2] == head and user.get("type") == "User"
                and can_write(user.get("login"))):
            return match[1] == "approve"
    return False


def verified_completion(child):
    if child["state"] != "closed" or child.get("state_reason") != "completed":
        return False
    number = child["number"]
    _, state = checkpoint(number)
    pull_number = state.get("pullNumber") if state else None
    if type(pull_number) is not int or pull_number < 1:
        return False
    pr = read_repo(f"pulls/{pull_number}")
    base = pr.get("base") or {}
    source = pr.get("head") or {}
    head, branch = source.get("sha"), source.get("ref")
    if (pr.get("number") != pull_number or not pr.get("merged_at")
            or base.get("ref") not in {"main", "dev"} or (base.get("repo") or {}).get("full_name") != REPO
            or not re.fullmatch(r"[a-f0-9]{40}", pr.get("merge_commit_sha") or "")
            or not re.fullmatch(r"[a-f0-9]{40}", head or "")
            or not branch or (source.get("repo") or {}).get("full_name") != REPO):
        return False
    query = urlencode({"event": "pull_request", "head_sha": head, "branch": branch, "per_page": 20})
    runs = read_repo(f"actions/workflows/ci.yml/runs?{query}")["workflow_runs"]
    # GitHub can clear the PR association from Actions runs after a merge.
    # If it is present, it must still identify this PR.
    latest = next((run for run in runs if
                   run.get("event") == "pull_request" and run.get("head_sha") == head
                   and run.get("head_branch") == branch
                   and (run.get("head_repository") or {}).get("full_name") == REPO
                   and (run.get("pull_requests") == [] or any(
                       link.get("number") == pull_number for link in (run.get("pull_requests") or [])
                   ))), None)
    if not latest or (latest.get("status"), latest.get("conclusion")) != ("completed", "success"):
        return False
    jobs = read_repo(f"actions/runs/{latest['id']}/attempts/{latest['run_attempt']}/jobs?per_page=100")["jobs"]
    successful = {
        job["name"] for job in jobs if job.get("conclusion") == "success"
    }

    if not (successful & {"테스트 및 빌드", "Test and build"}
            and successful & {"UI 테스트", "UI test"}):
        return False
    automatic_review = any(
        review.get("head") == head and (review.get("result") or {}).get("status") == "pass"
        for review in state.get("reviews", [])
    )
    return (automatic_review or verified_human_review(pr, head)
            or verified_operator_command(pull_number, head))


def next_child(children):
    for child in children:
        if child["state"] == "open":
            return child
        if not verified_completion(child):
            raise Hold(f"서브 이슈 #{child['number']}의 최종 HEAD 리뷰·CI 및 main 머지를 확인하세요.")
    return None


def dispatch(number, parent):
    subprocess.run([
        "gh", "workflow", "run", "ai-development.yml", "--repo", REPO, "--ref", "main",
        "-f", f"issue={number}", "-f", f"sequence_parent={parent}",
    ], check=True, capture_output=True, text=True)


def reconcile(number, *, confirm=False, actor=None):
    parent = read_repo(f"issues/{number}")
    if SEQUENTIAL not in labels(parent) or parent["state"] != "open":
        return "independent"
    if confirm and not can_write(actor):
        raise Hold("순차 계획의 재확인은 쓰기 권한이 있는 운영자만 할 수 있습니다.")
    comment, old = read_sequence(number)
    state = old or {"version": 1, "parent": number, "plan": None, "active": None}
    try:
        parent_labels = labels(parent)
        if parent_labels & (DEVELOPERS | {"ai:stop"}):
            raise Hold("상위 이슈의 중단 또는 개발 승인 라벨을 확인하세요.")
        if parent_of(number) is not None:
            raise Hold("상위 이슈는 중첩된 순차 실행을 사용할 수 없습니다.")
        try:
            plan, children = plan_for(parent)
        except Hold:
            if state["plan"] is not None:
                state = dict(state, reconfirm=True)
            raise
        if not authorized_label(number, SEQUENTIAL):
            raise Hold("쓰기 권한이 있는 운영자의 순차 실행 라벨을 확인하세요.")
        active = state["active"]
        if state["plan"] is not None and (state["plan"] != plan or state.get("reconfirm")):
            if not confirm or (active and not verified_completion(read_repo(f"issues/{active}"))):
                state = dict(state, reconfirm=True)
                raise Hold("서브 이슈 구성이나 순서가 바뀌었습니다. 기존 예약을 확인하고 계획을 재확인하세요.")
        target = next_child(children)
        if active and (not target or target["number"] != active):
            if not verified_completion(read_repo(f"issues/{active}")):
                raise Hold(f"예약된 서브 이슈 #{active}의 완료를 확인하세요.")
            active = None
        latest_parent = read_repo(f"issues/{number}")
        latest_labels = labels(latest_parent)
        if (latest_parent["state"] != "open" or SEQUENTIAL not in latest_labels
                or latest_labels & (DEVELOPERS | {"ai:stop"})
                or plan_for(latest_parent)[0] != plan):
            state = dict(state, reconfirm=state["plan"] is not None)
            raise Hold("순차 계획이 조회 중 바뀌었습니다. 현재 계획을 확인하세요.")
        updated = dict(state, plan=plan, active=active, reconfirm=False)
        if target is None:
            save_sequence(number, comment, updated, "검증 완료", "모든 직접 서브 이슈의 리뷰·CI와 main 머지를 확인했습니다.")
            return "complete"
        child = target["number"]
        selected = selected_development_label(labels(target))
        if labels(target) & {"ai:stop", SEQUENTIAL}:
            raise Hold(f"서브 이슈 #{child}의 중단 또는 개발 승인 라벨을 확인하세요.")
        if not selected or not authorized_label(child, selected):
            save_sequence(number, comment, updated, "승인 대기", f"서브 이슈 #{child}의 개발 승인을 기다립니다.")
            return "waiting"
        _, execution = checkpoint(child)
        if active:
            if execution and execution.get("status") in {"failed", "needs_human"}:
                raise Hold(f"서브 이슈 #{child}가 중단되었습니다. 현재 이슈를 확인하고 재개하세요.")
            phase = "진행 중" if execution else "실행 예약"
            message = (f"서브 이슈 #{child}의 완료를 기다립니다." if execution
                       else f"서브 이슈 #{child}의 예약된 실행을 확인하세요.")
            save_sequence(number, comment, updated, phase, message)
            return "active"
        if execution:
            raise Hold(f"서브 이슈 #{child}에 기존 자동 개발 기록이 있습니다. 중복 실행 여부를 확인하세요.")
        reserved = dict(updated, active=child)
        save_sequence(number, comment, reserved, "실행 예약", f"서브 이슈 #{child}를 예약했습니다.")
        # An ambiguous dispatch keeps the reservation. Only an operator may resume it.
        dispatch(child, number)
        return "active"
    except Hold as error:
        save_sequence(number, comment, state, "사람 확인 필요", str(error))
        return "held"


def gate(number, *, initial=False, sequence_parent=None):
    issue = read_repo(f"issues/{number}")
    if SEQUENTIAL in labels(issue):
        return False, None
    parent = parent_of(number)
    if not parent or SEQUENTIAL not in labels(parent):
        return sequence_parent is None, None
    parent_number = parent["number"]
    if (parent.get("repository_url") != REPOSITORY_URL or initial
            or (sequence_parent is not None and sequence_parent != parent_number)
            or parent["state"] != "open" or labels(parent) & (DEVELOPERS | {"ai:stop"})):
        return False, parent_number
    _, state = read_sequence(parent_number)
    if (not state or state["active"] != number or parent_of(parent_number) is not None
            or not authorized_label(parent_number, SEQUENTIAL)):
        return False, parent_number
    plan, children = plan_for(parent)
    if plan != state["plan"]:
        return False, parent_number
    for child in children:
        if child["number"] == number:
            selected = selected_development_label(labels(child))
            return (selected is not None and "ai:stop" not in labels(child)
                    and authorized_label(number, selected)), parent_number
        if not verified_completion(child):
            break
    return False, parent_number



def can_close_sequence(number):
    try:
        parent = read_repo(f"issues/{number}")
        _, state = read_sequence(number)
        if (not state or state["status"] != "검증 완료" or state["active"] or state.get("reconfirm")
                or labels(parent) & (DEVELOPERS | {"ai:stop"}) or parent_of(number) is not None):
            return False
        plan, children = plan_for(parent)
        return plan == state["plan"] and next_child(children) is None
    except Hold:
        return False

def output(**values):
    with Path(os.environ["GITHUB_OUTPUT"]).open("a", encoding="utf8") as stream:
        for key, value in values.items():
            print(f"{key}={value}", file=stream)


if __name__ == "__main__":
    number = int(os.environ["AI_ISSUE"])
    if number < 1:
        raise ValueError("이슈 번호는 양수여야 합니다.")
    if sys.argv[1:] == ["--gate"]:
        event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())
        raw_parent = (event.get("inputs") or {}).get("sequence_parent")
        if raw_parent and (not isinstance(raw_parent, str) or not re.fullmatch(r"[1-9][0-9]*", raw_parent)):
            raise ValueError("순차 상위 이슈 번호가 올바르지 않습니다.")
        try:
            allowed, parent = gate(number, initial=os.environ["GITHUB_EVENT_NAME"] == "issues" and not os.environ.get("AI_COMPLETION"),
                                   sequence_parent=int(raw_parent) if raw_parent else None)
        except Hold as error:
            print(error)
            allowed, parent = False, None
        output(allowed="true" if allowed else "false", parent=parent or "")
        if not allowed and os.environ.get("GITHUB_STEP_SUMMARY"):
            with Path(os.environ["GITHUB_STEP_SUMMARY"]).open("a", encoding="utf8") as summary:
                print("순차 실행 대기 · 상위 이슈의 진행 댓글에서 순서와 실행 예약을 확인하세요.", file=summary)
    elif sys.argv[1:] == ["--notify-parent"]:
        parent = parent_of(number)
        if parent and parent.get("repository_url") == REPOSITORY_URL and SEQUENTIAL in labels(parent):
            subprocess.run([
                "gh", "workflow", "run", "parent-completion.yml", "--repo", REPO, "--ref", "main",
                "-f", "mode=parent", "-f", f"issue={parent['number']}",
            ], check=True, capture_output=True, text=True)
    else:
        result = reconcile(number, confirm=os.environ.get("CONFIRM_SEQUENCE") == "true",
                           actor=os.environ.get("GITHUB_ACTOR"))
        output(sequence=result)
