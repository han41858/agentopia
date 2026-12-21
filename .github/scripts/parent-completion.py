"""Reconcile same-repository GitHub sub-issues from a trusted main workflow."""
import hashlib
import json
import os
import re
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

from sequential_development import SEQUENTIAL, can_close_sequence

REPO = "han41858/agentopia"


def api(path, *args, missing=False):
    result = subprocess.run(["gh", "api", f"repos/{REPO}/{path}", *args],
                            text=True, capture_output=True)
    if result.returncode:
        if missing and "HTTP 404" in result.stderr:
            return None
        raise RuntimeError(f"GitHub 요청 실패: {path}")
    return json.loads(result.stdout)


def snapshot(number):
    parent = api(f"issues/{number}")
    labels = {label["name"] for label in parent["labels"]}
    if parent["state"] != "open" or "ai:stop" in labels:
        return None
    pages = api(f"issues/{number}/sub_issues?per_page=100", "--paginate", "--slurp")
    children = {c["id"]: (c["state"], c["state_reason"], c["updated_at"]) for page in pages for c in page}
    total = parent["sub_issues_summary"]["total"]
    if not children or len(children) != total or any(
        state != "closed" or reason != "completed" for state, reason, _ in children.values()
    ):
        return None
    return (parent["title"], parent.get("body")), labels, children


def verify_queries():
    fixture = str(Path(__file__).with_name("verify-query-fixture.mjs").resolve())
    baseline = "efef5ccf5207c843cdf76a80aa0267a62699b551"
    with TemporaryDirectory() as root:
        checkout = Path(root) / "baseline"
        subprocess.run(["git", "worktree", "add", "--detach", str(checkout), baseline], check=True)
        try:
            for directory, version in [(checkout, "before"), (Path.cwd(), "after")]:
                subprocess.run(["node", fixture, version], cwd=directory,
                               env={"PATH": os.environ["PATH"]}, check=True)
        finally:
            subprocess.run(["git", "worktree", "remove", str(checkout)], check=True)
    return f"https://github.com/{REPO}/actions/runs/{int(os.environ['GITHUB_RUN_ID'])}"


def can_close_v2_sequence(number):
    verifier = Path(__file__).with_name("verify-v2-parent.mjs")
    result = subprocess.check_output(["node", str(verifier), str(number)], text=True)
    return result.strip() == "true"


def reconcile(number, evidence):
    first = snapshot(number)
    if not first:
        return
    content, labels, children = first
    if SEQUENTIAL in labels:
        allowed = (can_close_v2_sequence(number) if os.environ.get("AI_ENGINE_CHECKOUT")
                   else can_close_sequence(number))
        if not allowed:
            return
    automatic_check = "ai:verify-api-queries" in labels
    if automatic_check or "ai:tracking-only" not in labels:
        revision = os.environ.get("GITHUB_SHA", "")
        digest = hashlib.sha256(json.dumps(
            [content, sorted(labels), sorted(children.items()), revision], sort_keys=True
        ).encode()).hexdigest()
        marker = f"<!-- agentopia-parent-verification:{digest} -->"
        comments = api(f"issues/{number}/comments?per_page=100", "--paginate", "--slurp")
        recorded = any(c["user"]["login"] == "github-actions[bot]" and c["body"].endswith(marker)
                       for page in comments for c in page)
        if not recorded:
            if automatic_check:
                evidence = verify_queries()
            if not re.fullmatch(r"https://github\.com/han41858/agentopia/[A-Za-z0-9_./%?#=&~-]+", evidence):
                pending = "<!-- agentopia-parent-awaiting-evidence -->"
                if snapshot(number) == first and not any(
                    c["user"]["login"] == "github-actions[bot]" and c["body"].endswith(pending)
                    for page in comments for c in page
                ):
                    api(f"issues/{number}/comments", "-f",
                        f"body=모든 서브 이슈가 완료되었습니다. 부모 본문의 통합 완료 기준을 확인한 뒤 "
                        f"부모 이슈 검증 및 종료에서 부모 번호와 검증 결과 링크를 입력해 주세요.\n\n{pending}")
                return
            api(f"issues/{number}/comments", "-f", f"body=부모 통합 검증 완료 · {evidence}\n\n{marker}")
    if snapshot(number) == first:
        if SEQUENTIAL in labels and os.environ.get("AI_ENGINE_CHECKOUT") and not can_close_v2_sequence(number):
            return
        api(f"issues/{number}", "-X", "PATCH", "-f", "state=closed", "-f", "state_reason=completed")
        return True


def parent_of(child):
    parent = api(f"issues/{child}/parent", missing=True)
    if parent and parent["repository_url"] == f"https://api.github.com/repos/{REPO}":
        return parent["number"]
    return None


def reconcile_chain(number, evidence):
    seen = set()
    while number and number not in seen:
        seen.add(number)
        if not reconcile(number, evidence):
            break
        number = parent_of(number)
        evidence = ""


def reconcile_parents(numbers):
    """Candidates come from the workflow's listing; each one is verified again from its current state."""
    failures = []
    for number in numbers:
        try:
            reconcile_chain(number, "")
        except (RuntimeError, subprocess.CalledProcessError):
            failures.append(number)
    if failures:
        raise RuntimeError(f"부모 이슈 검증 실패: {failures}")


if __name__ == "__main__":
    if os.environ.get("GITHUB_EVENT_NAME") in ("schedule", "workflow_run", "repository_dispatch"):
        candidates = os.environ.get("PARENTS", "").split()
        if not all(re.fullmatch(r"[1-9]\d*", item) for item in candidates):
            raise ValueError("양의 이슈 번호가 필요합니다.")
        reconcile_parents([int(item) for item in candidates])
        raise SystemExit(0)
    number = int(os.environ["ISSUE"])
    if number < 1:
        raise ValueError("양의 이슈 번호가 필요합니다.")
    reconcile_chain(number, os.environ.get("EVIDENCE", ""))
