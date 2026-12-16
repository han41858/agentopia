import base64
import json
import re
import subprocess
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("progress_sync", Path(__file__).with_name("progress-sync.py"))
progress = importlib.util.module_from_spec(spec)
spec.loader.exec_module(progress)


class ProgressSyncTest(unittest.TestCase):
    def test_legacy_writer_does_not_fall_back_after_v2_checkpoint(self):
        def comment(record):
            marker = base64.b64encode(json.dumps(record).encode()).decode()
            return {"user": {"login": progress.BOT},
                    "body": f"<!-- agentopia-ai-state:{marker} -->"}
        comments = [comment({"issue": 7, "pullNumber": 9}),
                    comment({"common": {"issue": 7}, "engine": {}, "signature": "signed"})]
        with patch.object(progress.journal, "repo", return_value=comments), patch.object(progress, "repo") as api:
            progress.sync(7, lifecycle=True)
        api.assert_not_called()

    def test_node_journal_projects_to_pr_history(self):
        # Use the real renderer so format changes are checked across both runtimes.
        state = {"issue": 7, "pullNumber": 9, "runId": 12, "attempt": 1,
                 "status": "ready", "reason": "완료 단계 재개 필요"}
        payload = {"repository": progress.journal.REPO, "state": state,
                   "event": {"key": "resume", "text": state["reason"]}}
        renderer = Path(__file__).parent / "ai-development" / "journal.mjs"
        result = subprocess.run(["node", str(renderer)], input=json.dumps(payload),
                                capture_output=True, text=True, check=True)
        body = progress.pr_body(result.stdout, 9, 7)
        self.assertIn(f"[이슈 #7]({progress.ROOT}/issues/7)", body)
        self.assertIn("### 1차 실행", body)
        self.assertIn("완료 단계 재개 필요", body.split("**진행 기록**")[1])
        self.assertNotIn("agentopia-ai-state:", body)

    def test_same_pr_comment_survives_retry_and_keeps_reviews_and_user_comments(self):
        link = f"[PR #9]({progress.ROOT}/pull/9)"
        marker = "<!-- agentopia-pr-progress:7 -->"
        rows = [
            {"id": 1, "user": {"login": "owner"}, "body": marker},
            {"id": 2, "user": {"login": progress.BOT}, "body": "Claude 리뷰 · commit"},
        ]
        timeline = "### 1차 실행\n- 10:00 · CI 실패 " + link
        mutations = []

        def checkpoint(_):
            return ({"body": "현재 상태 " + link + "\n\n**진행 기록**\n" + timeline +
                     "\n\n<!-- agentopia-ai-state:private -->"}, {"issue": 7, "pullNumber": 9})

        def api(path, method="GET", body=None, **_):
            if method == "GET":
                return rows
            mutations.append(method)
            if method == "POST":
                rows.append({"id": 3, "user": {"login": progress.BOT}, "body": body})
            else:
                self.assertEqual(path, "issues/comments/3")
                rows[-1]["body"] = body

        with patch.object(progress.journal, "checkpoint", checkpoint), patch.object(progress, "repo", api):
            progress.sync(7)
            timeline += "\n### 2차 실행\n" + "\n".join(
                f"- 10:0{i} · {event} {link}" for i, event in enumerate(["수정 커밋", "CI 통과", "머지"], 1))
            progress.sync(7)
            progress.sync(7)
        self.assertEqual(mutations, ["POST", "PATCH"])
        self.assertEqual(rows[1]["body"], "Claude 리뷰 · commit")
        self.assertIn(timeline, rows[-1]["body"])
        self.assertNotIn("agentopia-ai-state", rows[-1]["body"])

    def test_replacement_requires_explicit_unique_reference_on_cancelled_issue(self):
        state = {"issue": 7}
        for text, reason, recorded in [("관련 #8", "not_planned", False),
                                       ("Superseded by #8", "completed", False),
                                       ("Superseded by #8", "not_planned", True)]:
            source = {"body": text, "state": "closed", "state_reason": reason}
            with self.subTest(text=text, reason=reason), patch.object(progress.journal, "checkpoint", return_value=({}, state)), patch.object(
                progress, "repo", side_effect=lambda path: source if path == "issues/7" else {}
            ), patch.object(progress.journal, "record_event") as write:
                progress.sync(7, lifecycle=True)
                self.assertEqual(write.called, reason == "not_planned")
                if write.called and not recorded:
                    self.assertNotIn("후속", write.call_args.args[-1])
                if recorded:
                    self.assertIn("후속 #8", write.call_args.args[-1])


    def test_completed_lifecycle_syncs_in_both_event_orders(self):
        for order in ("merge-first", "close-first"):
            with self.subTest(order=order):
                self.exercise_completed_lifecycle(order)

    def exercise_completed_lifecycle(self, order):
        state = {"issue": 7, "pullNumber": 9, "runId": 12, "attempt": 1,
                 "status": "needs_human", "reason": "수동 수정 요청",
                 "failureCode": "human_review_required", "head": "a" * 40}
        renderer = Path(__file__).parent / "ai-development" / "journal.mjs"
        payload = {"repository": progress.journal.REPO, "state": state,
                   "event": {"key": "stop", "text": state["reason"]}}
        rendered = subprocess.run(["node", str(renderer)], input=json.dumps(payload),
                                  text=True, capture_output=True, check=True).stdout
        issue_comment = {"id": 17, "body": rendered, "user": {"login": progress.BOT}}
        issue = {"state": "open", "updated_at": "2026-11-30T10:05:00Z"}
        pull = {"merged_at": None, "head": {"sha": "b" * 40},
                "base": {"ref": "dev", "repo": {"full_name": progress.journal.REPO}}}
        commits = [{"sha": "b" * 40, "parents": [{"sha": "0" * 40}], "commit": {
            "message": "수정\n\n<!-- agentopia-ai-issue:7 -->", "verification": {"verified": True},
            "author": {"name": "Publisher", "email": "p@example.com"},
            "committer": {"name": "GitHub", "email": "noreply@github.com"}}}]
        pr_comments = []
        writes = []
        fail_mirror = False

        def api(path, *, method="GET", body=None, **_):
            if method != "GET":
                if path == "issues/comments/19" and fail_mirror:
                    raise RuntimeError("PR mirror unavailable")
                writes.append(path)
                if path == "issues/comments/17":
                    issue_comment["body"] = body
                elif path == "issues/9/comments":
                    pr_comments.append({"id": 19, "body": body, "user": {"login": progress.BOT}})
                elif path == "issues/comments/19":
                    pr_comments[0]["body"] = body
                else:
                    self.fail(path)
                return
            return {"issues/7": issue, "pulls/9": pull, "pulls/9/commits?per_page=100": commits,
                    "issues/7/comments?per_page=100": [issue_comment],
                    "issues/9/comments?per_page=100": pr_comments}[path]

        def closed():
            issue.update(state="closed", state_reason="completed", closed_at="2026-11-30T10:06:00Z")

        def merged():
            pull["merged_at"] = "2026-11-30T10:06:00Z"

        def run_event(number=None):
            progress.sync(7, lifecycle=True, merged_pull=number)

        with patch.object(progress, "repo", api), patch.object(progress.journal, "repo", api):
            if order == "merge-first":
                merged()
                run_event(9)
                self.assertEqual(writes, [])
                closed()
                run_event()
            else:
                closed()
                run_event()
                self.assertEqual(writes, [])
                merged()
                run_event(10)
                self.assertEqual(writes, [])
                run_event(9)

            self.assertEqual(writes, ["issues/comments/17", "issues/9/comments"])
            body = issue_comment["body"]
            checkpoint = json.loads(base64.b64decode(re.search(r"agentopia-ai-state:([^ ]+)", body)[1]))
            self.assertEqual(checkpoint["status"], "merged")
            self.assertNotIn("failureCode", checkpoint)
            self.assertIn("수동 수정 요청", body)
            self.assertIn("수동 머지", body)
            self.assertRegex(body, r"<!-- event:[a-f0-9]{24}:manual_merge -->")
            self.assertEqual(checkpoint["outcome"], {"result": "manual", "pullNumber": 9, "manualResumes": 0,
                                                     "externalCommits": 0, "manualMerge": True, "mergedBy": None})
            self.assertIn("해결 완료 · 결과: 수동 완료 (수동 머지)", body.split("**진행 기록**")[0])
            self.assertIn("b" * 40, body)
            self.assertIn("해결 완료", pr_comments[0]["body"])
            run_event(9)
            run_event()
            self.assertEqual(len(writes), 2)

            issue.update(state="open", state_reason="reopened", closed_at=None,
                         updated_at="2026-11-30T10:10:00Z")
            fail_mirror = True
            with self.assertRaisesRegex(RuntimeError, "PR mirror unavailable"):
                run_event()
            fail_mirror = False
            run_event(9)
            run_event()
            body = issue_comment["body"]
            checkpoint = json.loads(base64.b64decode(re.search(r"agentopia-ai-state:([^ ]+)", body)[1]))
            self.assertEqual(checkpoint["status"], "reopened")
            self.assertIn("다시 열림", body.split("**진행 기록**")[0])
            self.assertIn("수동 머지", body.split("**진행 기록**")[1])
            self.assertRegex(body, r"<!-- event:[a-f0-9]{24}:reopened -->")
            self.assertNotIn("outcome", checkpoint)
            self.assertEqual([entry["result"] for entry in checkpoint["outcomeHistory"]], ["manual"])
            self.assertIn("다시 열림 · 이전 결과: 수동 완료", body.split("**진행 기록**")[0])
            self.assertIn("결과: 수동 완료", body.split("**진행 기록**")[1])
            self.assertIn("다시 열림", pr_comments[0]["body"])
            self.assertEqual(writes[-2:], ["issues/comments/17", "issues/comments/19"])
            self.assertEqual(len(writes), 4)

    def test_manual_merge_completes_when_classification_lookup_fails(self):
        source = {"state": "closed", "state_reason": "completed", "closed_at": "time"}
        pull = {"merged_at": "time", "head": {"sha": "b" * 40},
                "base": {"ref": "dev", "repo": {"full_name": progress.journal.REPO}}}
        failure = progress.journal.GitHubError("GitHub GET pulls/9/commits: HTTP 502")
        with patch.object(progress, "repo", side_effect=[source, pull, source]), patch.object(
            progress.journal, "repo", side_effect=failure
        ), patch.object(progress.journal, "checkpoint", return_value=({"body": ""}, {})), patch.object(
            progress.journal, "record_event"
        ) as write:
            self.assertTrue(progress.reconcile_lifecycle(7, {"issue": 7, "pullNumber": 9, "status": "needs_human"}, 9))
        self.assertEqual(write.call_args.kwargs["status"], "merged")
        self.assertEqual(write.call_args.kwargs["outcome"], {"result": "unclassified", "pullNumber": 9, "reason": str(failure)})
        self.assertIn(f"결과: 판정 불가 ({failure})", write.call_args.args[4])

    def test_preserves_automatic_completion_and_checks_latest_issue_state(self):
        source = {"state": "closed", "state_reason": "completed", "closed_at": "time"}
        reopened = {"state": "open", "state_reason": "reopened"}
        pull = {"merged_at": "time", "head": {"sha": "b" * 40},
                "base": {"ref": "dev", "repo": {"full_name": progress.journal.REPO}}}
        ready = {"issue": 7, "pullNumber": 9, "status": "ready"}
        with patch.object(progress.journal, "record_event") as write:
            with patch.object(progress, "repo", return_value=source) as read:
                self.assertTrue(progress.reconcile_lifecycle(7, dict(ready, status="merged"), 9))
                read.assert_called_once_with("issues/7")
            with patch.object(progress, "repo", side_effect=[source, pull, reopened]):
                self.assertFalse(progress.reconcile_lifecycle(7, ready, 9))
            with patch.object(progress, "repo", return_value=source):
                self.assertFalse(progress.reconcile_lifecycle(7, {"issue": 7}, None))
            with patch.object(progress, "repo", side_effect=[source, dict(pull, base={"ref": "main"})]):
                self.assertFalse(progress.reconcile_lifecycle(7, ready, 9))
            write.assert_not_called()

    def test_merge_replay_requires_local_integration_merge_and_matching_checkpoint(self):
        target_repo = {"full_name": progress.journal.REPO}
        pull = {"merged_at": "2026-12-03T14:00:00Z",
                "base": {"ref": "dev", "repo": target_repo},
                "head": {"repo": target_repo},
                "body": "<!-- agentopia-ai-issue:7 -->"}
        with patch.object(progress, "repo", return_value=pull) as lookup, patch.object(
            progress.journal, "checkpoint", return_value=(None, {"pullNumber": 9})
        ) as checkpoint:
            self.assertEqual(progress.merged_progress_target(9), 7)
            lookup.assert_called_once_with("pulls/9")
            checkpoint.assert_called_once_with(7)
            checkpoint.return_value = (None, {"pullNumber": 8})
            self.assertIsNone(progress.merged_progress_target(9))
            checkpoint.reset_mock()
            for changes in [
                {"merged_at": None},
                {"base": {"ref": "feature", "repo": target_repo}},
                {"head": {"repo": {"full_name": "another/fork"}}},
            ]:
                with self.subTest(changes=changes), patch.dict(pull, changes):
                    self.assertIsNone(progress.merged_progress_target(9))
            checkpoint.assert_not_called()

    def test_resolves_pr_issue_from_marker_or_trusted_comment(self):
        for body, comments, expected in [
            ("<!-- agentopia-ai-issue:7 -->", [], 7),
            ("<!-- agentopia-ai-issue:7 -->\n<!-- agentopia-ai-issue:8 -->", [], None),
            ("", [{"user": {"login": progress.BOT}, "body": "<!-- agentopia-pr-progress:7 -->"}], 7),
            ("", [{"user": {"login": "owner"}, "body": "<!-- agentopia-pr-progress:7 -->"}], None),
        ]:
            with self.subTest(body=body, comments=comments), patch.object(
                progress, "repo", side_effect=lambda path, **_: {"body": body} if path == "pulls/9" else comments
            ):
                self.assertEqual(progress.resolve_merge_issue(9), expected)
