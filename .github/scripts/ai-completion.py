"""Finalize a trusted AI development result without executing PR code."""

import hashlib
import json
from html import escape
import os
import re
import subprocess
import sys
import time

from issue_journal import (REPO, GitHubError, api, checkpoint, classify_completion, event_id, outcome_text,
                           record_event, repo, selected_development_label)
from sequential_development import gate


class RetryCompletion(RuntimeError):
    """The reviewed HEAD can be checked again after CI becomes available."""


class ManualChange(RuntimeError):
    """The reviewed issue, PR or HEAD changed outside the automation."""


def ready_state(issue):
    _, state = checkpoint(issue)
    if state and state.get("status") == "ready":
        head = state.get("head")
        if (re.fullmatch(r"[0-9a-f]{40}", head or "")
                and {"head": head, "result": {"status": "pass"}} in state.get("reviews", [])):
            return state
    return None


def eligible(issue, developer=None, *, snapshot=None):
    data = snapshot if snapshot is not None else repo(f"issues/{issue}")
    labels = {label["name"] for label in data["labels"]}
    roles = {"codex": "ai:develop", "claude": "ai:develop:claude"}
    selected = selected_development_label(labels)
    return (data["state"] == "open" and "ai:stop" not in labels and selected is not None
            and (developer is None or roles.get(developer) == selected))


def fingerprint(*parts):
    return hashlib.sha256("\0".join(str(part or "") for part in parts).encode()).hexdigest()


CI_BUILD_JOBS = {"테스트 및 빌드", "Test and build"}
CI_UI_JOBS = {"UI 테스트", "UI test"}


def playwright_eval_location(job, annotation):
    if job.get("name") not in CI_UI_JOBS or not annotation["path"].startswith("eval at evaluate ("):
        return None
    repository = re.escape(REPO.rsplit("/", 1)[-1])
    workspace = rf"/home/runner/work/{repository}/{repository}/"
    # Playwright reports the browser eval location as the annotation path.
    # Recover only a repository Playwright spec from a Node stack frame.
    location = re.compile(
        rf"(?:{workspace})?(e2e/(?:[\w-]+/)*[\w.-]+\.spec\.ts):([1-9]\d*):\d+"
    )
    for frame in re.findall(r"^ +at (.+)$", annotation["message"], re.MULTILINE):
        if frame.endswith(")") and " (" in frame:
            frame = frame.rsplit(" (", 1)[1][:-1]
        if match := location.fullmatch(frame):
            return match.groups()
    return None


def ci_jobs(ci):
    return repo(f"actions/runs/{ci['id']}/attempts/{ci['run_attempt']}/jobs?per_page=100")["jobs"]


# Failed CI steps of the Test and build job, by journal event type.
CI_STEP_TYPES = {
    "Run npm run format:check": "ci_format",
    "Run npm run build": "ci_typecheck",
    "Run npm test": "ci_test",
    "Node 테스트": "ci_test",
}


def ci_failure_type(jobs):
    kinds = set()
    for job in jobs:
        if job["conclusion"] != "failure":
            continue
        if job.get("name") in CI_UI_JOBS:
            kinds.add("ci_ui")
            continue
        steps = [step["name"] for step in job.get("steps", []) if step.get("conclusion") == "failure"]
        kinds.update(CI_STEP_TYPES.get(step, "ci_failed") for step in steps or [""])
    return kinds.pop() if len(kinds) == 1 else "ci_failed"


def ci_feedback(ci, jobs=None):
    jobs = ci_jobs(ci) if jobs is None else jobs
    return format_ci_feedback(
        ci, jobs, lambda job: repo(f"check-runs/{job['id']}/annotations?per_page=100")
    )


def format_ci_feedback(ci, jobs, read_annotations):
    failures = [job for job in jobs if job["conclusion"] == "failure"]
    if len(failures) == 1 and failures[0].get("name") in CI_BUILD_JOBS and [
        step["name"] for step in failures[0]["steps"] if step["conclusion"] == "failure"
    ] == ["Run npm run format:check"]:
        return "npm run format:check", None
    diagnostics = []
    for job in jobs:
        if job["conclusion"] != "failure":
            continue
        for item in read_annotations(job):
            if item["annotation_level"] != "failure":
                continue
            if item["path"].startswith(("e2e/", "src/", "server/", "api/")):
                location = item["path"], item["start_line"]
            else:
                location = playwright_eval_location(job, item)
            if location:
                path, line = location
                # Preserve the Playwright producer's full diagnostic before applying the shared cap.
                limit = 1750 if job.get("name") in CI_UI_JOBS else 1200
                diagnostics.append(f"{path[:250]}:{line} {item['message'][:limit]}")
    feedback = "\n".join(diagnostics).replace("\x00", "")[:4000]
    if feedback:
        return feedback, None
    steps = [step["name"] for job in failures for step in job.get("steps", [])
             if step.get("conclusion") == "failure"]
    # Only render plain, bounded check names in the issue comment.
    names = [re.sub(r"[^a-zA-Z0-9가-힣 ./_:*'-]", "", name)[:100] for name in steps[:4]]
    label = ", ".join(filter(None, names)) or "CI"
    link = f"https://github.com/{REPO}/actions/runs/{int(ci['id'])}/attempts/{int(ci['run_attempt'])}"
    return None, f"자동 수정할 위치를 확인할 수 없습니다. 실패한 검사: {label} ({link})"


def feedback_summary(feedback):
    """One sanitized line for the progress comment: the first diagnostic and the count of others."""
    if not feedback:
        return ""
    # Each diagnostic starts with a source path and line; messages and attachments follow it.
    items = re.split(r"\n(?=(?:e2e|src|server|api)/\S+:\d+ )", feedback)
    first = items[0].split("\n측정 첨부 ", 1)[0]
    first = re.sub(r"https?://\S*", " ", first, flags=re.IGNORECASE)
    first = " ".join(re.sub(r"[<>&@`\[\]\\]", " ", first).split())[:240]
    return f"{first} 외 {len(items) - 1}건" if len(items) > 1 else first


def request_recovery(issue, state, feedback=None, blocker=None, ci=None):
    if not state.get("recovery"):
        raise RuntimeError("Legacy review has no publication checkpoint. Human confirmation required.")
    # Development serializes per issue and accepts only the latest trusted ready run.
    extra = ["-f", f"ci_feedback={feedback}"] if feedback else []
    if ci and feedback:
        extra += ["-f", f"ci_attempt={int(ci['id'])}/{int(ci['run_attempt'])}"]
    if blocker:
        extra += ["-f", f"ci_blocker={blocker}"]
    subprocess.run(["gh", "workflow", "run", "ai-development.yml", "--repo", REPO,
                    "--ref", "main", "-f", f"issue={issue}", "-f", f"recovery_run={state['runId']}", *extra],
                   check=True)
    print(f"Issue #{issue}: requested development recovery and fresh validation.")


def main_head():
    return repo("git/ref/heads/main")["object"]["sha"]


def restore_draft(current):
    api("graphql", publisher=True, method="POST",
        query="mutation($id:ID!){convertPullRequestToDraft(input:{pullRequestId:$id}){pullRequest{id}}}",
        id=current["node_id"])


def restore_if_unchanged(current, previous):
    if (current["state"] == "open" and not current["draft"]
            and current["head"]["sha"] == previous["head"]["sha"] and current["base"]["ref"] == "main"
            and current["body"] == previous["body"] and current["title"] == previous["title"]):
        restore_draft(current)


def current_target(issue, number, state, *, undrafted_pr=None):
    if not eligible(issue, state.get("developer", "codex")) or ready_state(issue) != state:
        if undrafted_pr:
            restore_if_unchanged(repo(f"pulls/{number}"), undrafted_pr)
        return None
    current = repo(f"pulls/{number}")
    if current["head"]["sha"] != state["head"] or current["base"]["ref"] != "main" or current["state"] != "open":
        raise ManualChange("PR changed since review. Human confirmation required.")
    recovery = state.get("recovery")
    if recovery:
        if not current["draft"] and not undrafted_pr:
            raise ManualChange("PR draft status changed since review. Human confirmation required.")
        data = repo(f"issues/{issue}")
        if (fingerprint(data["title"], data.get("body")) != recovery["issue"]
                or fingerprint(number, current["title"], current["body"]) != recovery["pull"]):
            raise ManualChange("Issue or PR was edited since review. Human confirmation required.")
    if main_head() != state["base"]:
        if undrafted_pr:
            restore_if_unchanged(current, undrafted_pr)
        request_recovery(issue, state)
        return None
    return current


def current_ci(head, branch, number):
    runs = repo(f"actions/workflows/ci.yml/runs?event=pull_request&head_sha={head}&branch={branch}")["workflow_runs"]
    return next((r for r in runs if r["head_sha"] == head
                 and any(p["number"] == number for p in r["pull_requests"])), None)


def merged_target(pull, head):
    return (pull.get("merged_at") and pull["head"]["sha"] == head
            and pull["base"]["ref"] == "main"
            and re.fullmatch(r"[0-9a-f]{40}", pull.get("merge_commit_sha") or ""))


def merge_key(state):
    return f"auto-merge:{state['runId']}:{state['head']}"


def classify(issue, state, number, pull):
    try:
        comment, _ = checkpoint(issue)
    except GitHubError as error:
        # The merge and closure are already confirmed; record them without a guessed result.
        return {"result": "unclassified", "pullNumber": number, "reason": str(error)[:200]}
    body = (comment or {}).get("body", "")
    # Only this reviewed run's merge request shows that the automation merged the PR.
    automatic = event_id(merge_key(state)) in body
    return classify_completion(issue, number, pull, body, automatic_merge=automatic)


def complete(issue, run_id, summary=None):
    if summary is None:
        summary = {}
    summary.update(phase="완료 대상 확인", result="완료 대상 없음")
    # The merge and close may already have succeeded before the final comment write.
    closed = not eligible(issue)
    if closed:
        issue_data = repo(f"issues/{issue}")
        if (issue_data["state"], issue_data.get("state_reason")) != ("closed", "completed"):
            return
    state = ready_state(issue)
    if not state or (run_id and state["runId"] != run_id):
        print("No matching successful review.")
        return
    head = state["head"]
    developer = state.get("developer", "codex")
    if developer not in {"claude", "codex"}:
        return
    branch = f"ai/issue-{issue}-{developer}"
    pulls = repo(f"pulls?state=all&base=main&head=han41858:{branch}")
    matches = [p for p in pulls if p["head"]["sha"] == head
               and p["head"]["repo"] and p["head"]["repo"]["full_name"] == REPO
               and f"<!-- agentopia-ai-issue:{issue} -->" in (p["body"] or "")]
    if len(matches) != 1:
        raise ManualChange("Reviewed PR or commit changed.")
    pull = matches[0]
    number = pull["number"]
    summary["pull"] = number
    if closed and not merged_target(pull, head):
        return
    if run_id is None and os.environ.get("GITHUB_RUN_ID"):
        # AI completion is dispatched by hand only to resume the completion step.
        record_event(issue, state, number, f"completion-resume:{os.environ['GITHUB_RUN_ID']}",
                     "AI 개발 머지 및 종료 수동 재개", kind="manual_resume")
    if not pull["merged_at"]:
        if pull["state"] != "open":
            return
        summary.update(phase="CI 확인", result="완료 확인 필요")
        for _ in range(90):
            ci = current_ci(head, branch, number)
            if ci and ci["status"] == "completed":
                summary["ci"] = ci
                if not current_target(issue, number, state):
                    return
                if ci["conclusion"] == "failure" and state.get("recovery"):
                    jobs = ci_jobs(ci)
                    feedback, blocker = ci_feedback(ci, jobs)
                    record_event(issue, state, number, f"ci:{ci['id']}/{ci['run_attempt']}",
                                 f"CI 실패 · {blocker or feedback_summary(feedback)}", ci=ci,
                                 kind=ci_failure_type(jobs))
                    request_recovery(issue, state, feedback, blocker, ci)
                    summary.update(result="CI 실패 · 자동 후속 실행 대기",
                                   reason=blocker or feedback_summary(feedback))
                    return
                if ci["conclusion"] in {"cancelled", "timed_out", "stale"}:
                    raise RetryCompletion(f"CI {ci['conclusion']}. CI 통과 후 AI 개발 머지 및 종료를 실행하세요: {ci['html_url']}")
                if ci["conclusion"] != "success":
                    raise RuntimeError(f"CI did not pass: {ci['html_url']}")
                break
            if main_head() != state["base"]:
                if not current_target(issue, number, state):
                    return
            time.sleep(10)
        else:
            raise RetryCompletion("CI 대기 시간을 초과했습니다. CI 통과 후 AI 개발 머지 및 종료를 실행하세요.")
        current = current_target(issue, number, state)
        if not current:
            return
        summary["phase"] = "PR 머지"
        undrafted = current["draft"]
        if undrafted:
            api("graphql", publisher=True, method="POST",
                query="mutation($id:ID!){markPullRequestReadyForReview(input:{pullRequestId:$id}){pullRequest{id}}}",
                id=current["node_id"])
        try:
            if not current_target(issue, number, state, undrafted_pr=current if undrafted else None):
                return
            latest = current_ci(head, branch, number)
            if not latest or latest["status"] != "completed" or latest["conclusion"] in {"cancelled", "timed_out", "stale"}:
                raise RetryCompletion("CI 상태가 변경됐습니다. CI 통과 후 AI 개발 머지 및 종료를 실행하세요.")
            if latest["conclusion"] != "success":
                raise RuntimeError("Current HEAD CI is no longer successful.")
            if "AI_SEQUENTIAL_PARENT" in os.environ:
                expected_parent = int(os.environ["AI_SEQUENTIAL_PARENT"] or "0") or None
                allowed, current_parent = gate(issue, sequence_parent=expected_parent)
                if not allowed or current_parent != expected_parent:
                    raise RuntimeError("순차 실행의 머지 예약 또는 선행 검증이 바뀌었습니다.")
            record_event(issue, state, number, merge_key(state), "자동 머지 요청", kind="auto_merge")
            result = repo(f"pulls/{number}/merge", publisher=True, method="PUT",
                          sha=head, merge_method="squash", commit_title=f"{current['title']} (#{number})")
            if not result.get("merged"):
                raise RuntimeError("GitHub did not confirm the merge.")
        except (ValueError, RuntimeError):
            confirmed = repo(f"pulls/{number}")
            if not merged_target(confirmed, head):
                if undrafted:
                    restore_if_unchanged(confirmed, current)
                raise
        record_event(issue, state, number, f"ci:{latest['id']}/{latest['run_attempt']}:success",
                     "CI 통과", ci=latest, kind="ci_passed")
    confirmed = repo(f"pulls/{number}")
    if not merged_target(confirmed, head):
        raise RuntimeError("Cannot confirm the reviewed HEAD merged into main.")
    record_event(issue, state, number, f"merge:{head}", f"PR #{number} 머지 확인", kind="merged")
    summary["phase"] = "이슈 종료 확인"
    data = repo(f"issues/{issue}")
    if data["state"] == "open":
        if (not eligible(issue, developer, snapshot=data) or (state.get("recovery")
                and fingerprint(data["title"], data.get("body")) != state["recovery"]["issue"])):
            raise ManualChange("PR merged, but issue changed or closure is no longer authorized.")
        try:
            repo(f"issues/{issue}", method="PATCH", state="closed", state_reason="completed")
        except (ValueError, RuntimeError):
            # The write may already have succeeded. Inspect GitHub before retrying.
            pass
        data = repo(f"issues/{issue}")
    if (data["state"], data.get("state_reason")) != ("closed", "completed"):
        raise RuntimeError("PR merged, but completed issue closure is unconfirmed.")
    outcome = classify(issue, state, number, confirmed)
    record_event(issue, state, number, f"closed:{head}", f"이슈 #{issue} 해결 완료 · {outcome_text(outcome)}",
                 status="merged", kind="merged", outcome=outcome)
    if output := os.environ.get("GITHUB_OUTPUT"):
        with open(output, "a", encoding="utf-8") as handoff:
            print("child_closed=true", file=handoff)
    summary.update(result="머지 및 이슈 종료 확인", phase="완료")
    print(f"PR #{number} merged, issue #{issue} completed.")


def report_interruption(issue, run_id):
    state = ready_state(issue)
    if state and state["runId"] == run_id and state.get("pullNumber") and eligible(issue, state.get("developer", "codex")):
        record_event(issue, state, state["pullNumber"], f"resume-completion:{run_id}:{state['head']}",
                     "리뷰 통과 · 완료 단계 재개 필요. AI 개발 머지 및 종료에서 이슈 번호로 재개하세요.", status="ready",
                     kind="completion_interrupted")
        if output := os.environ.get("GITHUB_OUTPUT"):
            with open(output, "a", encoding="utf-8") as handoff:
                print("reported=true", file=handoff)


def stop_type(error, status):
    if isinstance(error, RetryCompletion):
        return "ci_waiting"
    if isinstance(error, ManualChange):
        return "manual_change"
    if isinstance(error, GitHubError):
        return "github_error"
    return "human_check" if status == "needs_human" else "execution_failed"


def write_completion_summary(issue, summary):
    if not (path := os.environ.get("GITHUB_STEP_SUMMARY")):
        return
    root = f"https://github.com/{REPO}"
    run = os.environ.get("GITHUB_RUN_ID", "")
    attempt = os.environ.get("GITHUB_RUN_ATTEMPT", "")
    links = [f"[이슈 #{issue}]({root}/issues/{issue})"]
    if number := summary.get("pull"):
        links.append(f"[PR #{number}]({root}/pull/{number})")
    if run.isdecimal() and attempt.isdecimal():
        links.append(f"[실행 시도]({root}/actions/runs/{run}/attempts/{attempt})")
    if ci := summary.get("ci"):
        ci_id, ci_attempt = ci.get("id"), ci.get("run_attempt")
        if type(ci_id) is int and type(ci_attempt) is int:
            links.append(f"[CI 검사]({root}/actions/runs/{ci_id}/attempts/{ci_attempt})")
    try:
        with open(path, "a", encoding="utf-8") as output:
            print(f"## {summary.get('result', '완료 단계 결과 미확인')} · " + " · ".join(links), file=output)
            print(f"\n마지막 단계 · {summary.get('phase', '완료 대상 확인')}", file=output)
            if reason := summary.get("reason"):
                print(f"\n<p>{escape(' '.join(reason.split()))}</p>", file=output)
    except OSError:
        print("Actions 완료 요약을 기록하지 못했습니다.", file=sys.stderr)


def main():
    run = os.environ.get("AI_REVIEW_RUN")
    issue = int(os.environ["AI_ISSUE"])
    run_id = int(run) if run else None
    summary = {}
    try:
        complete(issue, run_id, summary)
    except RuntimeError as error:
        summary.update(
            result="CI 대기" if isinstance(error, RetryCompletion) else "완료 단계 중단",
            reason=str(error),
        )
        state = ready_state(issue)
        if state and (not run_id or state["runId"] == run_id) and state.get("pullNumber"):
            number = state["pullNumber"]
            # CI waits and confirmed merges can resume from this reviewed HEAD.
            status = None
            if not isinstance(error, RetryCompletion) and not merged_target(repo(f"pulls/{number}"), state["head"]):
                status = "needs_human"
            record_event(issue, state, number, f"completion-stop:{state['head']}:{error}",
                         f"완료 단계 중단 · {error}", status=status, kind=stop_type(error, status))
        raise
    except subprocess.CalledProcessError:
        summary.update(result="완료 단계 중단", reason="후속 실행 요청 실패 · Actions 로그를 확인하세요.")
        raise
    except Exception:
        summary.update(result="완료 단계 실패", reason="Actions 로그에서 실패 원인을 확인하세요.")
        raise
    finally:
        write_completion_summary(issue, summary)


if __name__ == "__main__":
    try:
        if sys.argv[1:] == ["--report-interruption"]:
            report_interruption(int(os.environ["AI_ISSUE"]), int(os.environ["GITHUB_RUN_ID"]))
        elif sys.argv[1:] == ["--format-ci-feedback"]:
            data = json.load(sys.stdin)
            feedback, blocker = format_ci_feedback(
                data["ci"], data["jobs"],
                lambda job: data["annotations"].get(str(job["id"]), []),
            )
            print(json.dumps([feedback, blocker, feedback_summary(feedback)]))
        else:
            main()
    except RuntimeError as error:
        print(f"::error::{error}", flush=True)
        raise
