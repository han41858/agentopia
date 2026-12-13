"""Report trusted issue outcomes for a date window of AI development runs."""

import argparse
from collections import Counter
from datetime import date, datetime, time, timezone
import re
from zoneinfo import ZoneInfo

from issue_journal import OUTCOMES, checkpoint, repo


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("since", type=date.fromisoformat, help="inclusive KST date")
    parser.add_argument("until", type=date.fromisoformat, help="exclusive KST date")
    args = parser.parse_args()
    if args.since >= args.until:
        parser.error("since must precede until")
    kst = ZoneInfo("Asia/Seoul")
    start, end = [
        datetime.combine(day, time.min, kst).astimezone(timezone.utc).isoformat()
        for day in (args.since, args.until)
    ]
    query = f"created={start.replace('+00:00', 'Z')}..{end.replace('+00:00', 'Z')}"
    runs = []
    page = 1
    while True:
        batch = repo(
            f"actions/workflows/ai-development.yml/runs?{query}&per_page=100&page={page}"
        )["workflow_runs"]
        runs.extend(
            run for run in batch
            if start <= run["created_at"].replace("Z", "+00:00") < end
        )
        if len(batch) < 100:
            break
        # Filtered Actions searches return at most 1,000 results.
        if page == 10:
            parser.error("Actions result limit reached. Use a shorter date window.")
        page += 1

    issues = set()
    for run in runs:
        title = run["display_title"]
        match = re.search(r"(?:이슈|Issue) #([1-9][0-9]*)$", title)
        if match:
            issues.add(int(match[1]))

    print(f"실행 {len(runs)}건 · 이슈 {len(issues)}개 (현재 체크포인트 기준)")
    print("| 이슈 | 결과 | 중단 코드 |")
    print("| --- | --- | --- |")
    counts = Counter()
    for issue in sorted(issues):
        _, state = checkpoint(issue)
        state = state or {}
        outcome = (state.get("outcome") or {}).get("result")
        status = state.get("status", "missing")
        result = OUTCOMES.get(outcome, f"판정 불가 (`{status}`)")
        if not outcome:
            if repo(f"issues/{issue}")["state"] == "closed":
                result = "종료 · 완료 유형 미기록"
            elif status in {"needs_human", "failed"}:
                result = "사람 확인 필요" if status == "needs_human" else "실패"
        counts[result] += 1
        code = state.get("failureCode") or "—"
        print(f"| #{issue} | {result} | {code} |")
    for result, count in counts.items():
        print(f"- {result} {count}건 ({count / len(issues):.1%})")


if __name__ == "__main__":
    main()
