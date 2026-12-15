import issue_journal
import base64
import json
import subprocess
import sys
import importlib.util
import subprocess
import unittest
from contextlib import ExitStack
from tempfile import TemporaryDirectory
from pathlib import Path
from unittest.mock import Mock, patch

spec = importlib.util.spec_from_file_location("completion", Path(__file__).with_name("ai-completion.py"))
completion = importlib.util.module_from_spec(spec)
spec.loader.exec_module(completion)


class CompletionTest(unittest.TestCase):
    def test_unexpected_exception_is_reported_without_exposing_raw_error(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "summary"
            with patch.dict("os.environ", {
                "AI_ISSUE": "1",
                "AI_REVIEW_RUN": "",
                "GITHUB_STEP_SUMMARY": str(path),
            }), patch.object(completion, "complete", side_effect=ValueError("raw detail")):
                with self.assertRaises(ValueError):
                    completion.main()
            body = path.read_text()
            self.assertTrue(body.startswith("## 완료 단계 실패"))
            self.assertNotIn("raw detail", body)

    def test_summary_shows_result_before_reason_and_links_to_attempts(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "summary"
            with patch.dict("os.environ", {
                "GITHUB_STEP_SUMMARY": str(path),
                "GITHUB_RUN_ID": "81",
                "GITHUB_RUN_ATTEMPT": "2",
            }):
                completion.write_completion_summary(1, {
                    "result": "CI 실패 · 자동 후속 실행 대기",
                    "phase": "CI 확인",
                    "pull": 2,
                    "ci": {"id": 92, "run_attempt": 3},
                    "reason": "<검사 오류>",
                })
            body = path.read_text()
            self.assertTrue(body.startswith("## CI 실패 · 자동 후속 실행 대기"))
            self.assertIn("/issues/1", body)
            self.assertIn("/pull/2", body)
            self.assertIn("/runs/81/attempts/2", body)
            self.assertIn("/runs/92/attempts/3", body)
            self.assertIn("&lt;검사 오류&gt;", body)

    def run_case(self, ci="success", merged=False, changed=False, status="completed", stale_head=False, merge_error=False, stop_after_undraft=False, wrong_close=False, rerunning=False, dispatched=False, lookup_error=False):
        calls = []
        mutations = []
        retried = merge_error
        head = "a" * 40
        state = {"head": head, "base": "base", "runId": 7}
        pull = {"number": 2, "state": "closed" if merged else "open", "merged_at": merged,
                "head": {"sha": head, "repo": {"full_name": completion.REPO}},
                "base": {"ref": "main", "sha": "updated" if changed else "base"},
                "draft": True, "title": "Fix", "body": "<!-- agentopia-ai-issue:1 -->", "node_id": "id"}

        issue_state = {"state": "open"}
        ci_reads = 0

        def repo(path, **kwargs):
            nonlocal ci_reads
            if path == "issues/1":
                if kwargs:
                    calls.append(path)
                    issue_state.update(state="closed", state_reason="not_planned" if wrong_close else "completed")
                return issue_state
            if path == "pulls/2/merge" and not merge_error:
                pull.update(merged_at=True, merge_commit_sha="c" * 40, state="closed")
            if merged:
                pull["merge_commit_sha"] = "c" * 40
            if path == "git/ref/heads/main":
                return {"object": {"sha": "updated" if changed else "base"}}
            if path == "pulls/2/merge" and merge_error:
                raise RuntimeError("HTTP 502")
            if path.startswith("pulls?"):
                return [pull]
            if path.startswith("actions/"):
                ci_reads += 1
                return {"workflow_runs": [{"head_sha": "old" if stale_head else head, "pull_requests": [{"number": 2}], "status": "in_progress" if rerunning and ci_reads > 1 else status,
                                           "conclusion": ci, "html_url": "CI", "id": 81, "run_attempt": 1}]}
            if path == "pulls/2":
                return pull
            calls.append(path)
            return {"merged": True}

        def mutation(path, **kwargs):
            mutations.append(kwargs["query"])
            pull["draft"] = "convertPullRequestToDraft" in kwargs["query"]

        outcome = {"result": "autonomous", "pullNumber": 2, "manualResumes": 0, "externalCommits": 0,
                   "manualMerge": False, "mergedBy": "publisher"}
        text = "결과: 무개입 완료"
        evidence = ExitStack()
        if lookup_error:
            # The PR commit lookup fails only after the merge and closure are confirmed.
            failure = completion.GitHubError("GitHub GET pulls/2/commits: HTTP 502")
            evidence.enter_context(patch.object(completion, "checkpoint", return_value=({"body": ""}, state)))
            evidence.enter_context(patch.object(issue_journal, "repo", side_effect=failure))
            classifier = patch.object(completion, "classify", wraps=completion.classify)
            outcome = {"result": "unclassified", "pullNumber": 2, "reason": str(failure)}
            text = f"결과: 판정 불가 ({failure})"
        else:
            classifier = patch.object(completion, "classify", return_value=outcome)
        output = evidence.enter_context(TemporaryDirectory())
        evidence.enter_context(patch.dict(completion.os.environ, GITHUB_OUTPUT=f"{output}/out"))
        with evidence, patch.object(completion, "record_event") as journal, classifier as classify, patch.object(completion, "eligible", side_effect=lambda *_, **kwargs: not (stop_after_undraft and mutations)), patch.object(
            completion, "ready_state", return_value=state
        ), patch.object(completion, "repo", side_effect=repo), patch.object(completion, "api", side_effect=mutation), patch.object(
            completion.time, "sleep"
        ):
            if stop_after_undraft:
                completion.complete(1, 7)
                self.assertTrue(pull["draft"])
                self.assertEqual(len(mutations), 2)
            elif merge_error:
                with self.assertRaisesRegex(RuntimeError, "502"):
                    completion.complete(1, 7)
                self.assertTrue(pull["draft"])
                self.assertEqual(len(mutations), 2)
                merge_error = False
                completion.complete(1, 7)
            elif wrong_close or rerunning or changed or stale_head or ci != "success" or status != "completed":
                retryable = rerunning or ci in {"cancelled", "timed_out", "stale"} or status != "completed" or stale_head
                with self.assertRaises(completion.RetryCompletion if retryable else RuntimeError):
                    completion.complete(1, 7)
            elif dispatched:
                with patch.dict(completion.os.environ, GITHUB_RUN_ID="99"):
                    completion.complete(1, None)
                resume = journal.call_args_list.pop(0)
                self.assertEqual((resume.args[3], resume.kwargs["kind"]), ("completion-resume:99", "manual_resume"))
            else:
                completion.complete(1, 7)
            if not wrong_close and issue_state["state"] == "closed":
                requests = ["auto-merge"] * (2 if retried else 0 if merged else 1)
                self.assertEqual([c.args[3].split(":")[0] for c in journal.call_args_list],
                                 requests + (["merge", "closed"] if merged else ["ci", "merge", "closed"]))
                self.assertEqual(journal.call_args.kwargs["status"], "merged")
                self.assertEqual([c.kwargs["kind"] for c in journal.call_args_list],
                                 ["auto_merge"] * len(requests) + (["merged", "merged"] if merged else ["ci_passed", "merged", "merged"]))
                if requests:
                    self.assertEqual(journal.call_args_list[0].args[3], f"auto-merge:7:{head}")
                classify.assert_called_once_with(1, state, 2, pull)
                self.assertEqual(journal.call_args.kwargs["outcome"], outcome)
                self.assertEqual(journal.call_args.args[4], f"이슈 #1 해결 완료 · {text}")
                self.assertEqual(Path(output, "out").read_text(), "child_closed=true\n")
        return calls

    def test_interruption_notice_only_for_same_ready_run(self):
        state = {"runId": 7, "head": "a" * 40, "pullNumber": 2}
        with TemporaryDirectory() as tmp:
            output = Path(tmp) / "outputs"
            with patch.dict(completion.os.environ, GITHUB_OUTPUT=str(output)), patch.object(
                completion, "ready_state", return_value=state
            ), patch.object(completion, "eligible", return_value=True), patch.object(completion, "record_event") as journal:
                completion.report_interruption(1, 6)
                journal.assert_not_called()
                self.assertFalse(output.exists())
                completion.report_interruption(1, 7)
                self.assertEqual(journal.call_args.kwargs["status"], "ready")
                self.assertEqual(output.read_text(), "reported=true\n")

    def test_cancelled_ci_is_retryable(self):
        self.assertEqual(self.run_case(ci="cancelled"), [])

    def test_main_records_retryable_ci_without_invalidating_review(self):
        state = {"runId": 7, "head": "a" * 40, "pullNumber": 2}
        for error, status, kind in [(completion.RetryCompletion("CI timed out"), None, "ci_waiting"),
                                    (completion.ManualChange("PR changed"), "needs_human", "manual_change"),
                                    (completion.GitHubError("GitHub GET pulls: HTTP 502"), "needs_human", "github_error"),
                                    (RuntimeError("Unexpected"), "needs_human", "human_check")]:
            with self.subTest(error=error), patch.dict(completion.os.environ, AI_ISSUE="1", AI_REVIEW_RUN="7"), patch.object(
                completion, "complete", side_effect=error
            ), patch.object(completion, "ready_state", return_value=state), patch.object(
                completion, "repo", return_value={"merged_at": None}
            ), patch.object(completion, "record_event") as journal:
                with self.assertRaises(type(error)):
                    completion.main()
                self.assertEqual(journal.call_args.kwargs["status"], status)
                self.assertEqual(journal.call_args.kwargs["kind"], kind)

    def test_ci_failure_type_follows_failed_job_and_step(self):
        def job(name, *failed):
            return {"name": name, "conclusion": "failure",
                    "steps": [{"name": step, "conclusion": "failure"} for step in failed]}

        passed = {"name": "UI test", "conclusion": "success", "steps": []}
        cases = [
            ([job("Test and build", "Run npm run build"), passed], "ci_typecheck"),
            ([job("Test and build", "Run npm test")], "ci_test"),
            ([job("Test and build", "Run npm run format:check")], "ci_format"),
            ([job("UI test", "Run npm run test:ui")], "ci_ui"),
            ([job("Test and build", "Run npm ci --ignore-scripts")], "ci_failed"),
            ([job("Test and build", "Run npm run build"), job("UI test", "Run npm run test:ui")], "ci_failed"),
            ([job("Test and build")], "ci_failed"),
        ]
        for jobs, kind in cases:
            with self.subTest(kind=kind):
                self.assertEqual(completion.ci_failure_type(jobs), kind)

    def test_completion_requires_reviewed_developer_label(self):
        issue = {"state": "open", "labels": [{"name": "ai:develop:claude"}]}
        with patch.object(completion, "repo", return_value=issue):
            self.assertTrue(completion.eligible(74, "claude"))
            self.assertFalse(completion.eligible(74, "codex"))
            issue["labels"].append({"name": "ai:develop"})
            self.assertTrue(completion.eligible(74, "codex"))
            self.assertFalse(completion.eligible(74, "claude"))
            issue["labels"].append({"name": "ai:stop"})
            self.assertFalse(completion.eligible(74, "codex"))

    def test_close_authorization_uses_same_snapshot_as_fingerprint(self):
        opened = {"state": "open", "labels": [{"name": "ai:develop"}]}
        with patch.object(completion, "repo", side_effect=AssertionError("unexpected second issue read")):
            self.assertTrue(completion.eligible(155, "codex", snapshot=opened))
            self.assertFalse(completion.eligible(155, "codex", snapshot={**opened, "state": "closed"}))

    def test_localized_ci_job_names_preserve_failure_classification(self):
        unit = {"name": "테스트 및 빌드", "conclusion": "failure",
                "steps": [{"name": "Node 테스트", "conclusion": "failure"}]}
        ui = {"name": "UI 테스트", "conclusion": "failure", "steps": []}
        self.assertEqual(completion.ci_failure_type([unit]), "ci_test")
        self.assertEqual(completion.ci_failure_type([ui]), "ci_ui")
        unit["steps"][0]["name"] = "Run npm run format:check"
        self.assertEqual(completion.format_ci_feedback({}, [unit], lambda _: []),
                         ("npm run format:check", None))

    def test_node_test_annotations_are_actionable_for_ci_repair(self):
        job = {"id": 9, "conclusion": "failure", "name": "Test and build",
               "steps": [{"name": "Run npm test", "conclusion": "failure"}]}
        annotation = {"annotation_level": "failure", "path": "server/model.test.ts",
                      "start_line": 94, "message": "review stage — expected active"}
        feedback, blocker = completion.format_ci_feedback({}, [job], lambda _: [annotation])
        self.assertIsNone(blocker)
        self.assertEqual(feedback, "server/model.test.ts:94 review stage — expected active")

    def test_ui_annotation_preserves_both_measurements_in_repair_feedback(self):
        module = Path(__file__).with_name("ai-development") / "ui-report.mjs"
        message = subprocess.run(
            ["node", "--input-type=module", "-e", """
const { annotation } = await import(process.argv[1]);
const line = annotation({
  path: 'e2e/layout.spec.ts', line: 94, title: 'Viewport',
  message: 'Locator: ' + 'x'.repeat(900) + '\\nExpected: < 5.5\\nReceived: 7',
  attachments: '측정 첨부 「before」: ' + 'x'.repeat(460) +
    '\\n측정 첨부 「after」: {"gap":7}',
});
process.stdout.write(line.split('::').at(-1).replaceAll('%0A', '\\n'));
""", module.resolve().as_uri()],
            capture_output=True, text=True, check=True,
        ).stdout
        job = {"id": 9, "conclusion": "failure", "name": "UI 테스트", "steps": []}
        annotation = {"annotation_level": "failure", "path": "e2e/layout.spec.ts",
                      "start_line": 94, "message": message}
        self.assertGreater(message.index("「after」"), 1200)
        feedback, blocker = completion.format_ci_feedback({}, [job], lambda _: [annotation])
        self.assertIsNone(blocker)
        self.assertIn("Expected: < 5.5\nReceived: 7", feedback)
        self.assertIn('측정 첨부 「after」: {"gap":7}', feedback)
        feedback, _ = completion.format_ci_feedback({}, [job], lambda _: [annotation] * 4)
        self.assertEqual(len(feedback), 4000)

    def test_ci_feedback_uses_failed_attempt_source_annotations(self):
        jobs = {"jobs": [{"id": 9, "conclusion": "failure"}, {"id": 8, "conclusion": "success"}]}
        annotations = [{"annotation_level": "failure", "path": ".github", "message": "exit 1"},
                       {"annotation_level": "failure", "path": "e2e/dialogs.spec.ts", "start_line": 94,
                        "message": "locator failed"}]
        with patch.object(completion, "repo", side_effect=[jobs, annotations]) as fetch:
            self.assertEqual(completion.ci_feedback({"id": 7, "run_attempt": 2}),
                             ("e2e/dialogs.spec.ts:94 locator failed", None))
            self.assertEqual([c.args[0] for c in fetch.call_args_list],
                             ["actions/runs/7/attempts/2/jobs?per_page=100", "check-runs/9/annotations?per_page=100"])

    def test_ci_feedback_recovers_playwright_eval_location_from_stack(self):
        jobs = {"jobs": [{"id": 9, "name": "UI test", "conclusion": "failure", "steps": []}]}
        annotation = {
            "annotation_level": "failure",
            "path": "eval at evaluate (:370:30), <anonymous>",
            "start_line": 73,
            "message": (
                "Error: locator.evaluate: 유산 그림의 간격을 측정하지 못했습니다.\n"
                "    at eval (eval at evaluate (:370:30), <anonymous>:73:67)\n"
                "    at heritageArtGaps (/home/runner/work/agentopia/agentopia/e2e/layout.spec.ts:210:15)"
            ),
        }
        with patch.object(completion, "repo", side_effect=[jobs, [annotation]]):
            feedback, blocker = completion.ci_feedback({"id": 7, "run_attempt": 2})
        self.assertIsNone(blocker)
        self.assertTrue(feedback.startswith("e2e/layout.spec.ts:210 Error:"))

        annotation["message"] = (
            "Error: locator.evaluate: 유산 그림의 간격을 측정하지 못했습니다.\n"
            "    at /home/runner/work/agentopia/agentopia/e2e/layout.spec.ts:1711:28"
        )
        with patch.object(completion, "repo", side_effect=[jobs, [annotation]]):
            feedback, blocker = completion.ci_feedback({"id": 7, "run_attempt": 2})
        self.assertIsNone(blocker)
        self.assertTrue(feedback.startswith("e2e/layout.spec.ts:1711 Error:"))

        for frame in (
            "    at test (/tmp/other/e2e/layout.spec.ts:210:15)",
            "    at /tmp/other/e2e/layout.spec.ts:1711:28",
            "    at e2e/../layout.spec.ts:1711:28",
        ):
            with self.subTest(frame=frame):
                annotation["message"] = frame
                with patch.object(completion, "repo", side_effect=[jobs, [annotation]]):
                    feedback, blocker = completion.ci_feedback({"id": 7, "run_attempt": 2})
                self.assertIsNone(feedback)
                self.assertIn("자동 수정할 위치를 확인할 수 없습니다", blocker)

    def test_feedback_summary_is_one_sanitized_line(self):
        feedback = (
            "e2e/layout.spec.ts:845 배치 — Error: 왕국 너비\n\nExpected: 407.75\nReceived: 69.59\n"
            "측정 첨부 「@team [x](https://example.com)」: {\"a\":\"<b>\"}\n"
            "src/main.tsx:4 Property `x` does not exist"
        )
        summary = completion.feedback_summary(feedback)
        self.assertEqual(summary, "e2e/layout.spec.ts:845 배치 — Error: 왕국 너비 Expected: 407.75 Received: 69.59 외 1건")
        self.assertEqual(completion.feedback_summary("npm run format:check"), "npm run format:check")
        self.assertEqual(completion.feedback_summary(None), "")
        injected = completion.feedback_summary("src/a.ts:1 @admin <img> [link](https://evil.example) `code`" + "x" * 500)
        self.assertNotRegex(injected, r"[@<>\[\]`\n]|https?:")
        self.assertLessEqual(len(injected), 240)

    def test_cli_returns_feedback_blocker_and_summary(self):
        data = {"ci": {"id": 7, "run_attempt": 1},
                "jobs": [{"id": 9, "name": "UI test", "conclusion": "failure", "steps": []}],
                "annotations": {"9": [{"annotation_level": "failure", "path": "e2e/layout.spec.ts", "start_line": 3,
                                       "message": "배치 — Expected: 1\nReceived: 2\n측정 첨부 「값」: {\"w\":2}"}]}}
        result = subprocess.run([sys.executable, str(Path(__file__).with_name("ai-completion.py")), "--format-ci-feedback"],
                                input=json.dumps(data), capture_output=True, text=True, check=True)
        feedback, blocker, summary = json.loads(result.stdout)
        self.assertIn("측정 첨부 「값」: {\"w\":2}", feedback)
        self.assertIsNone(blocker)
        self.assertEqual(summary, "e2e/layout.spec.ts:3 배치 — Expected: 1 Received: 2")

    def test_completion_records_the_summary_and_dispatches_full_feedback(self):
        head = "a" * 40
        state = {"head": head, "base": "base", "runId": 7, "recovery": {"issue": "i"}}
        pull = {"number": 2, "state": "open", "merged_at": None, "draft": True,
                "head": {"sha": head, "repo": {"full_name": completion.REPO}},
                "body": "<!-- agentopia-ai-issue:1 -->"}
        ci = {"head_sha": head, "pull_requests": [{"number": 2}], "status": "completed",
              "conclusion": "failure", "id": 81, "run_attempt": 1}
        feedback = "e2e/layout.spec.ts:9 배치 — Expected: 1\nReceived: 2\n측정 첨부 「값」: {\"w\":2}"

        def repo(path, **kwargs):
            if path.startswith("pulls?"):
                return [pull]
            if path.startswith("actions/runs/81/attempts/1/jobs"):
                return {"jobs": [{"id": 9, "name": "UI test", "conclusion": "failure", "steps": []}]}
            return {"workflow_runs": [ci]}

        with patch.object(completion, "eligible", return_value=True), patch.object(
            completion, "ready_state", return_value=state
        ), patch.object(completion, "repo", side_effect=repo), patch.object(
            completion, "current_target", return_value=pull
        ), patch.object(completion, "ci_feedback", return_value=(feedback, None)), patch.object(
            completion, "record_event"
        ) as journal, patch.object(completion, "request_recovery") as recovery:
            completion.complete(1, 7)
        self.assertEqual(journal.call_args.args[4], "CI 실패 · e2e/layout.spec.ts:9 배치 — Expected: 1 Received: 2")
        self.assertEqual(journal.call_args.kwargs["kind"], "ci_ui")
        self.assertEqual(recovery.call_args.args[2], feedback)

    def test_format_only_failure_with_no_file_annotations(self):
        job = {"id": 17, "name": "Test and build", "conclusion": "failure",
               "steps": [{"name": "Run npm run format:check", "conclusion": "failure"}]}
        with patch.object(completion, "repo", return_value={"jobs": [job]}) as fetch:
            self.assertEqual(completion.ci_feedback({"id": 7, "run_attempt": 2}), ("npm run format:check", None))
            fetch.assert_called_once()
        with patch.object(completion, "repo", side_effect=[{"jobs": [job, dict(job, name="UI test")]}, [], []]):
            feedback, blocker = completion.ci_feedback({"id": 7, "run_attempt": 2})
            self.assertIsNone(feedback)
            self.assertIn("Run npm run format:check", blocker)
            self.assertIn("/actions/runs/7/attempts/2", blocker)

    def test_paginated_comments(self):
        result = Mock(returncode=0, stdout='{"id":1}\n{"id":2}\n')
        with patch.object(completion.subprocess, "run", return_value=result) as run:
            self.assertEqual(completion.api("comments", pages=True), [{"id": 1}, {"id": 2}])
            self.assertIn("--paginate", run.call_args.args[0])
            self.assertNotIn("--slurp", run.call_args.args[0])

    def test_replayed_ci_after_closure_preserves_current_checkpoint(self):
        earlier = {"issue": 1, "runId": 7, "attempt": 1, "status": "ready", "reason": "CI 대기"}
        latest = dict(earlier, runId=8, status="merged", reason="이슈 해결 완료")
        encoded = base64.b64encode(json.dumps(earlier).encode()).decode()
        comment = {"id": 93, "body": f"CI 대기\n\n<!-- agentopia-ai-state:{encoded} -->"}
        current = earlier
        writes = []

        def patch_comment(path, *, method, body):
            self.assertEqual((path, method), ("issues/comments/93", "PATCH"))
            comment["body"] = body
            writes.append(body)

        with patch.object(issue_journal, "checkpoint", side_effect=lambda _: (comment, current)), patch.object(
            issue_journal, "repo", side_effect=patch_comment
        ):
            args = (1, earlier, 2, "ci:11/1", "CI 실패")
            completion.record_event(*args, ci={"id": 11, "run_attempt": 1})
            current = latest
            completion.record_event(1, latest, 2, "closed", latest["reason"], status="merged")
            current = dict(latest, phase="완료")
            completion.record_event(*args, ci={"id": 11, "run_attempt": 1})
        self.assertEqual(len(writes), 2)
        self.assertTrue(comment["body"].startswith("**2차 실행 · 완료"))
        self.assertEqual(comment["body"].count("CI 실패"), 1)

    def test_recorded_event_marker_carries_type(self):
        state = {"issue": 1, "runId": 7, "attempt": 1, "status": "ready", "reason": "CI 대기"}
        encoded = base64.b64encode(json.dumps(state).encode()).decode()
        comment = {"id": 93, "body": f"CI 대기\n\n<!-- agentopia-ai-state:{encoded} -->"}

        def patch_comment(path, *, method, body):
            comment["body"] = body

        with patch.object(issue_journal, "checkpoint", return_value=(comment, state)), patch.object(
            issue_journal, "repo", side_effect=patch_comment
        ):
            completion.record_event(1, state, 2, "ci:11/1", "CI 실패", ci={"id": 11, "run_attempt": 1}, kind="ci_ui")
        self.assertRegex(comment["body"], r"CI 실패 .*<!-- event:[a-f0-9]{24}:ci_ui -->")

    def test_merge_before_close(self):
        self.assertEqual(self.run_case(), ["pulls/2/merge", "issues/1"])

    def test_merge_error_restores_draft_for_retry(self):
        self.assertEqual(self.run_case(merge_error=True), ["pulls/2/merge", "issues/1"])

    def test_stop_after_undraft_restores_without_merge(self):
        self.assertEqual(self.run_case(stop_after_undraft=True), [])

    def test_resume_after_merge(self):
        self.assertEqual(self.run_case(merged=True), ["issues/1"])

    def test_classification_lookup_error_after_merge_still_completes(self):
        self.assertEqual(self.run_case(lookup_error=True), ["pulls/2/merge", "issues/1"])

    def test_manual_completion_dispatch_records_resume(self):
        self.assertEqual(self.run_case(dispatched=True), ["pulls/2/merge", "issues/1"])

    def test_changed_ci_during_undraft(self):
        self.assertEqual(self.run_case(rerunning=True), [])

    def test_wrong_closed_reason_is_not_completion(self):
        self.assertEqual(self.run_case(wrong_close=True), ["pulls/2/merge", "issues/1"])

    def test_failed_ci_or_changed_base(self):
        self.assertEqual(self.run_case(ci="failure"), [])
        self.assertEqual(self.run_case(changed=True), [])

    def test_stale_ci_result_dispatches_review_instead_of_merging(self):
        state = {"runId": 17, "issue": 1, "base": "old", "head": "reviewed", "recovery": {
            "issue": completion.fingerprint("task", ""), "pull": completion.fingerprint(2, "Fix", "<!-- agentopia-ai-issue:1 -->")}}
        pull = {"number": 2, "title": "Fix", "body": "<!-- agentopia-ai-issue:1 -->", "draft": True,
                "state": "open", "merged_at": None, "head": {"sha": "reviewed", "repo": {"full_name": completion.REPO}},
                "base": {"sha": "old", "ref": "main"}}
        def repo(path, **kwargs):
            self.assertFalse(kwargs)
            if path == "git/ref/heads/main":
                return {"object": {"sha": "new"}}
            if path.startswith("pulls?"):
                return [pull]
            if path.startswith("actions/"):
                return {"workflow_runs": [{"head_sha": "reviewed", "status": "completed", "conclusion": "success",
                                           "pull_requests": [{"number": 2}]}]}
            if path == "issues/1":
                return {"title": "task", "body": ""}
            self.assertEqual(path, "pulls/2")
            return pull
        with patch.object(completion, "eligible", return_value=True), patch.object(completion, "ready_state", return_value=state), patch.object(completion, "repo", side_effect=repo), patch.object(completion.subprocess, "run") as dispatch:
            completion.complete(1, 16)
            dispatch.assert_not_called()
            completion.complete(1, 17)
            dispatch.assert_called_once()
            self.assertIn("recovery_run=17", dispatch.call_args.args[0])

    def test_success_for_an_older_head_never_merges(self):
        self.assertEqual(self.run_case(stale_head=True), [])

    def test_waits_for_whole_ci_workflow(self):
        # ci.yml 실행은 Test and build와 UI test가 모두 끝나야 completed가 됩니다.
        # 어느 한 작업이 진행 중이거나 실패하면 머지하지 않습니다.
        self.assertEqual(self.run_case(status="in_progress"), [])
        self.assertEqual(self.run_case(ci="failure"), [])


def api_commit(issue=1, verified=True, marker=True):
    message = "✨ 기능: 변경" + (f"\n\n<!-- agentopia-ai-issue:{issue} -->" if marker else "") + "\n\nCo-authored-by: Codex <noreply@openai.com>"
    return {"sha": "1" * 40, "parents": [{"sha": "0" * 40}], "commit": {
        "message": message, "author": {"name": "Publisher", "email": "publisher@example.com"},
        "committer": {"name": "GitHub", "email": "noreply@github.com"}, "verification": {"verified": verified}}}


def merge_commit(name, email, message):
    return {"sha": "2" * 40, "parents": [{"sha": "0" * 40}, {"sha": "3" * 40}], "commit": {
        "message": message, "author": {"name": name, "email": email},
        "committer": {"name": name, "email": email}, "verification": {"verified": False}}}


BOT_MERGE = merge_commit(*issue_journal.ACTIONS_GIT, "main 기준 갱신\n\n<!-- agentopia-ai-issue:1 -->")
CHAT_DEV_MERGE = merge_commit("Owner", "owner@example.com", "Merge branch 'main' into ai/issue-1-codex")
CHAT_COMMIT = {"sha": "4" * 40, "parents": [{"sha": "0" * 40}], "commit": {
    "message": "🐛 수정\n\nCo-authored-by: Codex <noreply@openai.com>",
    "author": {"name": "Codex", "email": "noreply@openai.com"},
    "committer": {"name": "Codex", "email": "noreply@openai.com"}, "verification": {"verified": False}}}


def event(kind=None, text="기록"):
    suffix = f":{kind}" if kind else ""
    return f"- 2026-12-02T00:00:00Z · {text} <!-- event:{'a' * 24}{suffix} -->"


class CompletionOutcomeTest(unittest.TestCase):
    def outcome(self, commits, body="", automatic_merge=True, merged_by="publisher"):
        pull = {"merged_by": {"login": merged_by}, "user": {"login": "publisher"}}
        with patch.object(issue_journal, "repo", return_value=commits) as read:
            outcome = issue_journal.completion_outcome(1, 2, pull, body, automatic_merge=automatic_merge)
        read.assert_called_once_with("pulls/2/commits?per_page=100", pages=True)
        return outcome

    def test_three_results_and_edge_cases(self):
        resumed = event("manual_resume", "수동 재개 요청과 게시 상태를 확인했습니다.")
        cases = [
            ("no intervention", [api_commit(), BOT_MERGE], "", True, "autonomous"),
            ("manual resume only", [api_commit()], resumed, True, "resumed"),
            ("resume with chat-session commit", [api_commit(), CHAT_COMMIT], resumed, True, "manual"),
            ("chat-session main merge only", [api_commit(), CHAT_DEV_MERGE], "", True, "manual"),
            ("manual merge only", [api_commit()], "", False, "manual"),
            ("manual merge event", [api_commit()], event("manual_merge"), True, "manual"),
            ("web edit without marker", [api_commit(marker=False)], "", True, "manual"),
            ("other issue marker", [api_commit(issue=9)], "", True, "manual"),
            ("unsigned API-like commit", [api_commit(verified=False)], "", True, "manual"),
            ("legacy resume text", [api_commit()], event(text="수동 재개 요청과 게시 상태를 확인했습니다."), True, "resumed"),
            ("omitted resume", [api_commit()], "생략된 1~2차: 수동 재개 1 <!-- omitted:1-2:manual_resume=1 -->", True, "resumed"),
            ("reduced run resume", [api_commit()], "세부 기록 생략: 진행 1500, 수동 재개 1 <!-- history-full:progress=1500,manual_resume=1 -->", True, "resumed"),
            ("other progress only", [api_commit()], event("ci_repair") + "\n" + event(), True, "autonomous"),
        ]
        for name, commits, body, automatic, result in cases:
            with self.subTest(name):
                self.assertEqual(self.outcome(commits, body, automatic)["result"], result)

    def test_evidence_fields_and_text(self):
        body = event("manual_resume") + "\n" + event("manual_resume")
        outcome = self.outcome([api_commit(), CHAT_COMMIT], body, automatic_merge=False)
        self.assertEqual(outcome, {"result": "manual", "pullNumber": 2, "manualResumes": 2, "externalCommits": 1,
                                   "manualMerge": True, "mergedBy": "publisher"})
        self.assertEqual(issue_journal.outcome_text(outcome), "결과: 수동 완료 (수동 재개 2 · 자동화 외 커밋 1 · 수동 머지)")
        self.assertEqual(self.outcome([api_commit()], merged_by="someone")["result"], "manual")
        self.assertEqual(issue_journal.outcome_text(self.outcome([api_commit()])), "결과: 무개입 완료")

    def test_automatic_merge_requires_this_runs_merge_request(self):
        state = {"runId": 7, "head": "a" * 40}
        pull = {"merged_by": {"login": "publisher"}, "user": {"login": "publisher"}}
        for key, result in [(f"auto-merge:7:{'a' * 40}", "autonomous"), (f"auto-merge:6:{'a' * 40}", "manual")]:
            body = f"- 기록 <!-- event:{issue_journal.event_id(key)}:auto_merge -->"
            with self.subTest(key=key), patch.object(completion, "checkpoint", return_value=({"body": body}, state)), \
                    patch.object(issue_journal, "repo", return_value=[api_commit()]):
                self.assertEqual(completion.classify(1, state, 2, pull)["result"], result)

    def test_event_id_matches_journal_renderer(self):
        state = {"issue": 1, "runId": 7, "attempt": 1, "status": "ready", "reason": "CI 대기"}
        renderer = Path(__file__).parent / "ai-development" / "journal.mjs"
        payload = {"repository": completion.REPO, "state": state,
                   "event": {"key": "auto-merge:7:" + "a" * 40, "text": "자동 머지 요청", "type": "auto_merge"}}
        rendered = subprocess.run(["node", str(renderer)], input=json.dumps(payload),
                                  text=True, capture_output=True, check=True).stdout
        self.assertIn(f"<!-- event:{issue_journal.event_id(payload['event']['key'])}:auto_merge -->", rendered)
