import importlib.util
from pathlib import Path
import re
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("parents", Path(__file__).with_name("parent-completion.py"))
parents = importlib.util.module_from_spec(spec)
spec.loader.exec_module(parents)


class ParentCompletionTest(unittest.TestCase):
    def test_sequential_tracker_requires_coordinator_evidence_before_closing(self):
        snapshot = ("body", {"ai:tracking-only", "ai:sequential"}, {2: "completed"})
        for allowed in (False, True):
            with self.subTest(allowed=allowed), patch.object(
                parents, "snapshot", return_value=snapshot
            ), patch.object(parents, "can_close_sequence", return_value=allowed), patch.object(
                parents, "api", return_value=[]
            ) as api:
                parents.reconcile(1, "")
                self.assertEqual(api.called, allowed)

    def test_v2_sequence_rechecks_after_integration_evidence(self):
        snapshot = ("body", {"ai:verify-api-queries", "ai:sequential"}, {2: "completed"})
        for current in (True, False):
            with self.subTest(current=current), patch.dict(parents.os.environ, {"AI_ENGINE_CHECKOUT": "engine"}), patch.object(
                parents, "snapshot", return_value=snapshot
            ), patch.object(parents, "can_close_v2_sequence", side_effect=[True, current]) as check, patch.object(
                parents, "verify_queries", return_value="https://github.com/han41858/agentopia/actions/runs/1"
            ) as verify, patch.object(parents, "api", return_value=[]) as api:
                parents.reconcile(1, "")
                verify.assert_called_once()
                self.assertEqual(check.call_count, 2)
                self.assertEqual(any("PATCH" in call.args for call in api.call_args_list), current)

    def test_runs_on_events_without_any_schedule(self):
        workflows = Path(__file__).resolve().parents[1] / "workflows"
        text = (workflows / "parent-completion.yml").read_text(encoding="utf-8")
        triggers = text.split("\npermissions:", 1)[0]
        self.assertNotIn("schedule", text)
        self.assertIn("  workflow_run:\n    workflows: ['AI 자동 개발']\n    types: [completed]\n", triggers)
        self.assertIn("  issues:\n    types: [closed, reopened, labeled, unlabeled]\n", triggers)
        self.assertIn("  workflow_dispatch:\n", triggers)
        # A completion signal is accepted only from this repository's default-branch development workflow.
        for condition in [
            "github.event.workflow_run.path == '.github/workflows/ai-development.yml'",
            "github.event.workflow_run.head_repository.full_name == github.repository",
            "github.event.workflow_run.head_branch == 'main'",
            "github.event.workflow_run.conclusion == 'success'",
        ]:
            self.assertIn(condition, text)
        # The verifier reads the engine the call sites pin.
        pin = re.search(r"ENGINE_SHA: ([0-9a-f]{64})\n", text)[1]
        for name in ["ai-development.yml", "ai-reconcile.yml", "ai-compatibility.yml"]:
            call = (workflows / name).read_text(encoding="utf-8")
            self.assertEqual(set(re.findall(r"han41858/ai-dev-workflows@([0-9a-f]+)", call)), {pin}, name)
            self.assertNotIn("schedule", call, name)
        # Neither reconciliation is polled. Schedules with another purpose stay allowed,
        # as long as they do not start these two workflows in a roundabout way.
        self.assertFalse((workflows / "ai-reconcile-schedule.yml").exists())
        for file in sorted(workflows.glob("*.yml")):
            other = file.read_text(encoding="utf-8")
            if re.search(r"^  schedule:", other, re.M):
                for target in ["ai-reconcile.yml", "parent-completion.yml"]:
                    self.assertNotIn(target, other, file.name)
        self.assertIn("  workflow_dispatch:\n", (workflows / "ai-reconcile.yml").read_text(encoding="utf-8"))

    def test_relation_change_signal_starts_the_same_scan(self):
        text = (Path(__file__).resolve().parents[1] / "workflows/parent-completion.yml").read_text(encoding="utf-8")
        self.assertIn("  repository_dispatch:\n    types: [ai-dependencies-changed-v1]\n", text)
        # Schedule and signals share the scan; issue events and manual runs name their target.
        self.assertIn("- if: github.event_name != 'issues' && github.event_name != 'workflow_dispatch'\n", text)
        # The signal carries no target: neither its payload nor the triggering run is read.
        self.assertNotIn("client_payload", text)
        self.assertNotIn("workflow_run.id", text)

    def test_signal_candidates_are_verified_from_their_current_state(self):
        # A listed candidate whose relations changed since the listing is not closed.
        parent = {"title": "Tracker", "state": "open", "labels": [{"name": "ai:tracking-only"}],
                  "sub_issues_summary": {"total": 2}}
        children = [[{"id": 1, "state": "closed", "state_reason": "completed", "updated_at": "now"},
                     {"id": 2, "state": "open", "state_reason": None, "updated_at": "now"}]]
        with patch.object(parents, "api", side_effect=
                lambda path, *args, **kwargs: children if "sub_issues" in path else parent) as api:
            parents.reconcile_parents([1])
        self.assertFalse(any("PATCH" in call.args for call in api.call_args_list))
        with patch.object(parents, "reconcile_chain", side_effect=[RuntimeError("x"), None]) as chain:
            with self.assertRaises(RuntimeError):
                parents.reconcile_parents([1, 2])
        self.assertEqual([call.args for call in chain.call_args_list], [(1, ""), (2, "")])

    def test_tracking_requires_complete_consistent_children(self):
        for total, states, close in [
            (0, [], False), (2, ["completed"], False),
            (1, ["not_planned"], False), (1, [None], False),
            (2, ["completed", "completed"], True)
        ]:
            parent = {"title": "Tracker", "state": "open", "labels": [{"name": "ai:tracking-only"}],
                      "sub_issues_summary": {"total": total}}
            children = [[{"id": i, "state": "closed" if value else "open",
                          "state_reason": value, "updated_at": "now"}] for i, value in enumerate(states)]
            with self.subTest(states=states), patch.object(parents, "api", side_effect=
                    lambda path, *args: children if "sub_issues" in path else parent) as api:
                parents.reconcile(1, "")
                self.assertEqual(any("PATCH" in call.args for call in api.call_args_list), close)

    def test_changed_children_and_missing_evidence_keep_parent_open(self):
        for later, labels in [(None, {"ai:tracking-only"}), ("same", set())]:
            initial = ("body", labels, {2: "completed"})
            with patch.object(parents, "snapshot", side_effect=[initial, later]), patch.object(parents, "api", return_value=[]) as api:
                parents.reconcile(1, "")
                self.assertFalse(any("PATCH" in call.args for call in api.call_args_list))

    def test_failed_verification_prevents_closure(self):
        with patch.object(parents, "snapshot", return_value=("body", {"ai:verify-api-queries"}, {})), patch.object(
            parents, "verify_queries", side_effect=RuntimeError("fixture failed")
        ), patch.object(parents, "api", return_value=[]) as api, self.assertRaises(RuntimeError):
            parents.reconcile(1, "")
        self.assertTrue(all(len(call.args) == 3 and call.args[1] == "--paginate" for call in api.call_args_list))

    def test_missing_or_injected_evidence_leaves_one_waiting_notice(self):
        comments = []
        def api(path, *args):
            self.assertIn("/comments", path)
            if "--paginate" in args:
                return [comments]
            comments.append({"user": {"login": "github-actions[bot]"}, "body": args[-1][5:]})
        with patch.object(parents, "api", side_effect=api), patch.object(
            parents, "snapshot", return_value=("same", set(), {2: "completed"})
        ):
            parents.reconcile(1, "https://github.com/han41858/agentopia/issues/2\n@team")
            parents.reconcile(1, "")
        self.assertEqual(len(comments), 1)
        self.assertIn("통합 완료 기준", comments[0]["body"])

    def test_closure_continues_up_chain_without_reusing_child_evidence(self):
        with patch.object(parents, "reconcile", side_effect=[True, None]) as reconcile, patch.object(
            parents, "parent_of", return_value=7
        ) as lookup:
            parents.reconcile_chain(8, "manual-evidence")
        self.assertEqual([call.args for call in reconcile.call_args_list], [(8, "manual-evidence"), (7, "")])
        lookup.assert_called_once_with(8)
