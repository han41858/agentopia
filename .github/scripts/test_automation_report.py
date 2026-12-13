from datetime import date
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from automation_report import gate_skipped, period_runs, report_snapshot


def run(identifier, issue, conclusion="success"):
    return {"id": identifier, "display_title": f"AI development for Issue #{issue}",
            "conclusion": conclusion, "status": "completed", "run_attempt": 1}


class AutomationReportTest(unittest.TestCase):
    @patch("automation_report.subprocess.run")
    def test_kst_window_includes_both_dates(self, gh):
        gh.return_value.stdout = ""
        period_runs(date(2026, 12, 9), date(2026, 12, 13), kst=True)
        query = parse_qs(urlsplit(gh.call_args.args[0][3]).query)
        self.assertEqual(query["created"], ["2026-12-08T15:00:00Z..2026-12-13T14:59:59Z"])
        period_runs(date(2026, 12, 9), date(2026, 12, 13))
        query = parse_qs(urlsplit(gh.call_args.args[0][3]).query)
        self.assertEqual(query["created"], ["2026-12-09..2026-12-13"])

    def test_localized_development_titles_and_sequence_gate(self):
        current = dict(run(10, 1), display_title="AI 자동 개발 · 이슈 #1")
        jobs = [{"steps": [
            {"name": "순차 개발 예약 확인", "conclusion": "success"},
            {"name": "AI 실행 환경의 브랜치 정책 확인", "conclusion": "skipped"},
            {"name": "초안 PR 개발 및 리뷰", "conclusion": "skipped"},
        ]}]
        self.assertTrue(gate_skipped(jobs))
        report = report_snapshot([current, run(11, 1)], lambda _: {"state": "open"},
                                 lambda _: (None, None), lambda _: jobs)
        self.assertEqual(report["runs"]["sequence_skipped"], 2)
        self.assertEqual(report["issues"]["current_outcomes"], {"sequence_waiting": 1})

    def test_deduplicates_issue_completion_and_distinguishes_success_from_sequence_wait(self):
        runs = [run(10, 1), run(11, 1), run(11, 1), run(12, 2), run(13, 3),
                run(14, 4, "failure"), run(15, 5)]
        issues = {
            1: {"state": "closed", "state_reason": "completed"},
            2: {"state": "open"},
            3: {"state": "open"},
            4: {"state": "open"},
            5: {"state": "closed", "state_reason": "completed"},
        }
        comment = {"body": ("### 1차 실행 · [Actions](https://github.com/han41858/agentopia/actions/runs/10/attempts/1)\n"
                            "<!-- omitted:1-2:manual_resume=2 -->")}
        journals = {
            1: (comment, {"runId": 11, "outcome": {"result": "manual"}}),
            2: ({"body": ""}, {"runId": 12, "status": "needs_human",
                                "phase": "개발", "failureCode": "read_budget", "reason": "테스트 근거 부족"}),
            5: ({"body": ""}, {"runId": 15, "status": "merged"}),
        }
        steps = [
            {"name": "Check sequential development reservation", "conclusion": "success"},
            {"name": "Verify the AI environment branch policy", "conclusion": "skipped"},
            {"name": "Develop and review a draft PR", "conclusion": "skipped"},
        ]
        report = report_snapshot(runs, issues.__getitem__,
                                 lambda issue: journals.get(issue, (None, None)),
                                 lambda _: [{"steps": steps}])
        self.assertEqual(report["runs"]["total"], 6)
        self.assertEqual(report["runs"]["by_actions_result"], {"success": 5, "failure": 1})
        self.assertEqual(report["runs"]["sequence_skipped"], 1)
        self.assertEqual(report["runs"]["missing_journal"], 1)
        self.assertEqual(report["issues"]["current_outcomes"], {
            "manual": 1, "needs_human": 1, "sequence_waiting": 1,
            "missing_journal": 1, "unclassified": 1,
        })
        self.assertEqual(report["issue_rows"][1], {
            "issue": 2, "result": "needs_human", "reason_code": "read_budget",
        })
        self.assertEqual(report["current_blockers"][0]["reason_code"], "read_budget")
        self.assertEqual(report["lifetime_journal_events_for_cohort"], {"manual_resume": 2})

    def test_reports_completion_after_a_stop_without_claiming_a_verified_manual_merge(self):
        report = report_snapshot(
            [run(10, 1)],
            lambda _: {"state": "closed", "state_reason": "completed"},
            lambda _: ({"body": "<!-- event:123456789012345678901234 -->"},
                       {"runId": 10, "status": "needs_human"}),
            lambda _: self.fail("recorded runs need no jobs lookup"),
        )
        self.assertEqual(report["issues"]["current_outcomes"],
                         {"completed_after_recorded_stop": 1})
        self.assertEqual(report["lifetime_journal_events_for_cohort"],
                         {"untyped_legacy": 1})


if __name__ == "__main__":
    unittest.main()
