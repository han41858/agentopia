"""Read-only cohort report for Agentopia AI development runs."""
import argparse
from collections import Counter
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo
import json
import re
import subprocess
from urllib.parse import urlencode

from issue_journal import GitHubError, OUTCOMES, REPO, checkpoint, event_counts, repo


RUN_TITLE = re.compile(
    r"(?:AI development (?:for Issue|· (?:Develop and review|dependency|restart|review|refresh) · Issue)|AI 자동 개발 · 이슈) #([1-9]\d*)"
)


def period_runs(start, end, *, kst=False):
    if kst:
        zone = ZoneInfo("Asia/Seoul")
        start, end = (
            datetime.combine(day, time.min, zone).astimezone(timezone.utc)
            for day in (start, end + timedelta(days=1))
        )
        end -= timedelta(seconds=1)
        start, end = (value.strftime("%Y-%m-%dT%H:%M:%SZ") for value in (start, end))
    query = urlencode({"created": f"{start}..{end}", "per_page": 100})
    result = subprocess.run([
        "gh", "api", "--paginate",
        f"repos/{REPO}/actions/workflows/ai-development.yml/runs?{query}",
        "--jq", ".workflow_runs[] | @json",
    ], capture_output=True, text=True, check=True)
    return [json.loads(line) for line in result.stdout.splitlines() if line]


def gate_skipped(jobs):
    expected = (
        (("순차 개발 예약 확인", "Check sequential development reservation"), "success"),
        (("AI 실행 환경의 브랜치 정책 확인", "Verify the AI environment branch policy"), "skipped"),
        (("초안 PR 개발 및 리뷰", "Develop and review a draft PR"), "skipped"),
    )
    for job in jobs:
        steps = {step["name"]: step.get("conclusion") for step in job.get("steps", [])}
        if all(any(steps.get(name) == conclusion for name in names) for names, conclusion in expected):
            return True
    return False


def report_snapshot(runs, read_issue, read_checkpoint, read_jobs):
    """Count runs once per ID and classify each linked issue once."""
    by_issue = {}
    run_results = Counter()
    seen = set()
    unmatched = 0
    for run in runs:
        if run["id"] in seen:
            continue
        seen.add(run["id"])
        run_results[run.get("conclusion") or run.get("status") or "unknown"] += 1
        match = RUN_TITLE.fullmatch(run.get("display_title") or "")
        if not match:
            unmatched += 1
            continue
        by_issue.setdefault(int(match[1]), []).append(run)

    issue_results = Counter()
    journal_events = Counter()
    blockers = []
    issue_rows = []
    skipped = 0
    missing_journal_runs = 0
    unreadable_runs = 0
    for number, observed in sorted(by_issue.items()):
        try:
            issue = read_issue(number)
            comment, state = read_checkpoint(number)
        except GitHubError:
            issue_results["unreadable"] += 1
            issue_rows.append({"issue": number, "result": "unreadable", "reason_code": None})
            unreadable_runs += len(observed)
            continue
        body = comment["body"] if comment else ""
        events = event_counts(body)
        if untyped := events.pop("other", 0):
            events["untyped_legacy"] += untyped
        journal_events.update(events)
        recorded_runs = {
            int(value) for value in re.findall(
                r"^### \d+차 실행[^\n]*?/actions/runs/(\d+)(?:/attempts/\d+)?\)",
                body, re.MULTILINE,
            )
        }
        if state and isinstance(state.get("runId"), int):
            recorded_runs.add(state["runId"])
        issue_skipped = 0
        for run in observed:
            if run["id"] in recorded_runs:
                continue
            if run.get("conclusion") == "success":
                try:
                    if gate_skipped(read_jobs(run)):
                        issue_skipped += 1
                        continue
                except GitHubError:
                    unreadable_runs += 1
                    continue
            missing_journal_runs += 1
        skipped += issue_skipped

        if issue.get("state") == "closed" and issue.get("state_reason") == "completed":
            outcome = ((state or {}).get("outcome") or {}).get("result")
            if outcome in OUTCOMES:
                result = outcome
            elif state and state.get("status") in {"needs_human", "failed"}:
                result = "completed_after_recorded_stop"
            else:
                result = "unclassified"
        elif issue.get("state") == "closed":
            result = "closed_other"
        elif state and state.get("status") in {"needs_human", "failed"}:
            result = state["status"]
            blockers.append({
                "issue": number,
                "phase": state.get("phase"),
                "reason_code": state.get("failureCode"),
                "reason": " ".join((state.get("reason") or "").split())[:240] or None,
            })
        elif state:
            result = "open_recorded"
        elif issue_skipped == len(observed):
            result = "sequence_waiting"
        else:
            result = "missing_journal"
        issue_results[result] += 1
        issue_rows.append({
            "issue": number, "result": result,
            "reason_code": (state or {}).get("failureCode"),
        })

    return {
        "runs": {
            "total": len(seen),
            "by_actions_result": dict(run_results),
            "sequence_skipped": skipped,
            "missing_journal": missing_journal_runs,
            "unreadable": unreadable_runs,
            "unmatched_title": unmatched,
        },
        "issues": {"total": len(by_issue), "current_outcomes": dict(issue_results)},
        "issue_rows": issue_rows,
        "current_blockers": blockers,
        "lifetime_journal_events_for_cohort": dict(journal_events),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--from", dest="start", required=True, type=date.fromisoformat)
    parser.add_argument("--through", dest="end", required=True, type=date.fromisoformat)
    parser.add_argument("--kst", action="store_true", help="interpret dates in Asia/Seoul")
    args = parser.parse_args()
    if args.start > args.end:
        parser.error("--from must be on or before --through")
    runs = period_runs(args.start, args.end, kst=args.kst)

    def jobs(run):
        return repo(
            f"actions/runs/{run['id']}/attempts/{run['run_attempt']}/jobs?per_page=100"
        )["jobs"]

    data = report_snapshot(runs, lambda number: repo(f"issues/{number}"), checkpoint, jobs)
    data["run_window_kst" if args.kst else "run_window_utc"] = {"from": str(args.start), "through": str(args.end)}
    data["window_may_be_truncated"] = len(runs) >= 1000
    print(json.dumps(data, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
