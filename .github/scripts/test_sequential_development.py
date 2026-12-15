import base64
import copy
import json
import unittest
from unittest.mock import patch

import sequential_development as sequence


def issue(number, tags=()):
    return {
        "number": number, "state": "open", "state_reason": None,
        "repository_url": sequence.REPOSITORY_URL,
        "labels": [{"name": tag} for tag in tags], "sub_issues_summary": {"total": 0},
    }


class SequenceTest(unittest.TestCase):
    def setUp(self):
        self.parent = issue(10, [sequence.SEQUENTIAL])
        self.parent["sub_issues_summary"]["total"] = 2
        self.children = [issue(21), issue(20, ["ai:develop"])]
        self.comments = []
        self.accepted = {10: sequence.SEQUENTIAL, 20: "ai:develop"}
        self.executions = {}
        self.complete = set()
        self.dependencies = {}
        self.writes = 0
        for name, effect in [
            ("repo", self.git_hub),
            ("checkpoint", lambda number: (None, self.executions.get(number))),
            ("authorized_label", lambda number, tag: self.accepted.get(number) == tag),
            ("verified_completion", lambda child: child["number"] in self.complete and child["state"] == "closed"),
            ("can_write", lambda actor: actor == "maintainer"),
        ]:
            mock = patch.object(sequence, name, side_effect=effect)
            self.addCleanup(mock.stop)
            mock.start()
        mock = patch.object(sequence, "dispatch")
        self.addCleanup(mock.stop)
        self.dispatch = mock.start()

    def git_hub(self, path, *, method="GET", **data):
        if method != "GET":
            self.writes += 1
            if path == "issues/10/comments":
                self.comments.append({
                    "id": 1, "body": data["body"], "user": {"login": "github-actions[bot]"},
                })
            elif path == "issues/comments/1":
                self.comments[0]["body"] = data["body"]
            else:
                self.fail(path)
            return {}
        if path == "issues/10":
            return copy.deepcopy(self.parent)
        if path.endswith("/parent"):
            number = int(path.split("/")[1])
            if number in {c["number"] for c in self.children}:
                return copy.deepcopy(self.parent)
            raise RuntimeError(f"GitHub GET {path}: HTTP 404")
        if path == "issues/10/sub_issues?per_page=100":
            return copy.deepcopy(self.children)
        if path == "issues/10/comments?per_page=100":
            return copy.deepcopy(self.comments)
        if "/dependencies/blocked_by" in path:
            return copy.deepcopy(self.dependencies.get(int(path.split("/")[1]), []))
        if path in {"issues/20", "issues/21"}:
            return copy.deepcopy(next(c for c in self.children if c["number"] == int(path.split("/")[1])))
        if path == "issues/99":
            return issue(99, ["ai:develop"])
        self.fail(path)

    def approve_first(self):
        self.children[0]["labels"] = [{"name": "ai:develop:claude"}]
        self.accepted[21] = "ai:develop:claude"

    def finish(self, number):
        child = next(c for c in self.children if c["number"] == number)
        child.update(state="closed", state_reason="completed")
        self.complete.add(number)

    def test_both_child_labels_require_codex_approval(self):
        self.approve_first()
        self.children[0]["labels"].append({"name": "ai:develop"})
        self.assertEqual(sequence.reconcile(10), "waiting")
        self.dispatch.assert_not_called()
        self.accepted[21] = "ai:develop"
        self.assertEqual(sequence.reconcile(10), "active")
        self.dispatch.assert_called_once_with(21, 10)
        self.assertEqual(sequence.gate(21, sequence_parent=10), (True, 10))
        self.assertEqual(sequence.gate(20), (False, 10))

    def test_follows_github_order_without_skipping_unapproved_first(self):
        self.assertEqual(sequence.gate(99, initial=True), (True, None))
        self.assertEqual(sequence.gate(20, initial=True), (False, 10))
        self.assertEqual(sequence.gate(10, initial=True), (False, None))
        self.assertEqual(sequence.reconcile(10), "waiting")
        self.dispatch.assert_not_called()
        self.approve_first()
        self.assertEqual(sequence.reconcile(10), "active")
        self.dispatch.assert_called_once_with(21, 10)
        self.assertEqual(sequence.gate(21, sequence_parent=10), (True, 10))
        self.assertEqual(sequence.gate(21, sequence_parent=11), (False, 10))
        self.assertEqual(sequence.gate(20), (False, 10))
        self.assertEqual(len(self.comments), 1)
        self.assertEqual(sequence.reconcile(10), "active")
        self.dispatch.assert_called_once()
        self.finish(21)
        self.assertEqual(sequence.reconcile(10), "active")
        self.assertEqual(self.dispatch.call_args.args, (20, 10))
        self.assertEqual(self.dispatch.call_count, 2)
        self.assertFalse(sequence.can_close_sequence(10))
        self.finish(20)
        self.assertEqual(sequence.reconcile(10), "complete")
        self.assertTrue(sequence.can_close_sequence(10))
        writes = self.writes
        self.assertEqual(sequence.reconcile(10), "complete")
        self.assertEqual(self.writes, writes)
        self.assertEqual(self.dispatch.call_count, 2)

    def test_ambiguous_dispatch_retains_reservation_for_operator(self):
        self.approve_first()
        self.dispatch.side_effect = RuntimeError("ambiguous")
        with self.assertRaisesRegex(RuntimeError, "ambiguous"):
            sequence.reconcile(10)
        _, state = sequence.read_sequence(10)
        self.assertEqual(state["active"], 21)
        self.assertEqual(sequence.reconcile(10), "active")
        self.dispatch.assert_called_once()
        # A trusted operator's manual development run can consume the reservation.
        self.assertEqual(sequence.gate(21), (True, 10))

    def test_failed_child_and_unverified_close_hold_successor(self):
        self.approve_first()
        sequence.reconcile(10)
        self.executions[21] = {"status": "needs_human"}
        self.assertEqual(sequence.reconcile(10), "held")
        self.children[0].update(state="closed", state_reason="completed")
        self.assertEqual(sequence.reconcile(10), "held")
        self.assertEqual(sequence.gate(20), (False, 10))
        self.dispatch.assert_called_once()

    def test_reordered_plan_requires_authorized_confirmation_even_if_restored(self):
        sequence.reconcile(10)
        self.children.reverse()
        self.assertEqual(sequence.reconcile(10), "held")
        self.children.reverse()
        self.approve_first()
        self.assertEqual(sequence.reconcile(10), "held")
        with self.assertRaises(sequence.Hold):
            sequence.reconcile(10, confirm=True, actor="read-only")
        self.assertEqual(sequence.reconcile(10, confirm=True, actor="maintainer"), "active")
        self.dispatch.assert_called_once_with(21, 10)

    def test_nested_cycle_and_unapproved_actor_do_not_dispatch(self):
        self.approve_first()
        self.children[0]["sub_issues_summary"]["total"] = 1
        self.assertEqual(sequence.reconcile(10), "held")
        self.children[0]["sub_issues_summary"]["total"] = 0
        self.dependencies[21] = [self.children[1]]
        self.assertEqual(sequence.reconcile(10), "held")
        self.dependencies.clear()
        self.accepted.pop(21)
        self.assertEqual(sequence.reconcile(10), "waiting")
        self.dispatch.assert_not_called()

    def test_reopened_predecessor_blocks_reserved_successor(self):
        self.approve_first()
        sequence.reconcile(10)
        self.finish(21)
        sequence.reconcile(10)
        self.children[0].update(state="open", state_reason="reopened")
        self.assertEqual(sequence.reconcile(10), "held")
        self.assertEqual(sequence.gate(20), (False, 10))
        self.assertEqual(self.dispatch.call_count, 2)


class EvidenceTest(unittest.TestCase):
    def test_requires_review_and_latest_required_ci_on_merged_head(self):
        head = "a" * 40
        other = "b" * 40
        child = dict(issue(21), state="closed", state_reason="completed")
        state = {"pullNumber": 30, "reviews": [{"head": head, "result": {"status": "pass"}}]}
        pr = {"number": 30, "merged_at": "2026-12-02T05:00:00Z",
              "merge_commit_sha": "c" * 40,
              "head": {"sha": head, "ref": "ai/issue-21-codex", "repo": {"full_name": sequence.REPO}},
              "base": {"ref": "main", "repo": {"full_name": sequence.REPO}}}
        run = {"id": 31, "run_attempt": 2, "head_sha": head, "status": "completed",
               "head_branch": "ai/issue-21-codex", "event": "pull_request",
               "head_repository": {"full_name": sequence.REPO},
               "conclusion": "success", "pull_requests": []}
        jobs = [{"name": name, "conclusion": "success"} for name in ("Test and build", "UI test")]

        def repo(path, **options):
            if path in {"pulls/30/reviews?per_page=100", "issues/30/comments?per_page=100"}:
                return []
            if path == "pulls/30":
                return pr
            if path.startswith("actions/workflows/ci.yml/runs?"):
                self.assertIn("branch=ai%2Fissue-21-codex", path)
                return {"workflow_runs": [run, dict(run, conclusion="success")]}
            self.assertEqual(path, "actions/runs/31/attempts/2/jobs?per_page=100")
            return {"jobs": jobs}

        with patch.object(sequence, "checkpoint", return_value=(None, state)), patch.object(sequence, "repo", side_effect=repo):
            self.assertTrue(sequence.verified_completion(child))
            with patch.dict(jobs[0], {"name": "테스트 및 빌드"}), patch.dict(
                jobs[1], {"name": "UI 테스트"}
            ):
                self.assertTrue(sequence.verified_completion(child))
            for field, wrong in (
                ("head_branch", "another-branch"),
                ("head_repository", {"full_name": "other/fork"}),
                ("event", "push"),
                ("pull_requests", [{"number": 99}]),
                ("pull_requests", None),
            ):
                with self.subTest(field=field), patch.dict(run, {field: wrong}):
                    self.assertFalse(sequence.verified_completion(child))
            with patch.dict(run, {"pull_requests": [{"number": 30}]}):
                self.assertTrue(sequence.verified_completion(child))
            pr["head"]["sha"] = other
            self.assertFalse(sequence.verified_completion(child))
            pr["head"]["sha"] = head
            pr["base"]["ref"] = "dev"
            self.assertTrue(sequence.verified_completion(child))
            pr["base"]["ref"] = "feature"
            self.assertFalse(sequence.verified_completion(child))
            pr["base"]["ref"] = "main"
            run["conclusion"] = "failure"
            self.assertFalse(sequence.verified_completion(child))
            run["conclusion"] = "success"
            jobs.pop()
            self.assertFalse(sequence.verified_completion(child))

    def test_manual_approval_requires_active_write_permission_and_final_head(self):
        head, old = "a" * 40, "b" * 40
        pr = {"number": 30, "user": {"login": "author"}}
        approval = {"state": "APPROVED", "commit_id": head,
                    "user": {"login": "operator", "type": "User"}}
        for reviews, allowed, expected in [
            ([approval], True, True),
            ([approval], False, False),
            ([dict(approval, commit_id=old)], True, False),
            ([approval, dict(approval, state="DISMISSED")], True, False),
            ([approval, dict(approval, state="CHANGES_REQUESTED")], True, False),
            ([approval, dict(approval, state="COMMENTED")], True, True),
            ([dict(approval, user={"login": "author", "type": "User"})], True, False),
            ([dict(approval, user={"login": "operator", "type": "Bot"})], True, False),
        ]:
            with self.subTest(reviews=reviews, allowed=allowed), patch.object(
                sequence, "read_repo", return_value=reviews
            ), patch.object(sequence, "can_write", return_value=allowed):
                self.assertEqual(sequence.verified_human_review(pr, head), expected)

    def test_repository_owner_can_authorize_exact_head_on_own_pr(self):
        head, old = "a" * 40, "b" * 40
        def command(action, sha, login="owner"):
            return {"body": f"agentopia-{action}-head: {sha}",
                    "user": {"login": login, "type": "User"}}
        approval = command("approve", head)
        for comments, expected in [
            ([approval], True),
            ([command("approve", old)], False),
            ([command("approve", head, "reader")], False),
            ([approval, command("revoke", head)], False),
            ([approval, command("revoke", head, "reader")], True),
        ]:
            with self.subTest(comments=comments), patch.object(
                sequence, "read_repo", return_value=comments
            ), patch.object(sequence, "can_write", side_effect=lambda login: login == "owner"):
                self.assertEqual(sequence.verified_operator_command(30, head), expected)

    def test_retries_reads_for_server_errors_without_retrying_permanent_errors(self):
        error = RuntimeError("GitHub GET issues/21: HTTP 503")
        with patch.object(sequence, "repo", side_effect=[error, error, issue(21)]) as repo, patch.object(
            sequence.time, "sleep"
        ) as sleep:
            self.assertEqual(sequence.read_repo("issues/21"), issue(21))
            self.assertEqual(repo.call_count, 3)
            self.assertEqual([c.args for c in sleep.call_args_list], [(1,), (2,)])
        with patch.object(sequence, "repo", side_effect=error) as repo, patch.object(sequence.time, "sleep"):
            with self.assertRaisesRegex(RuntimeError, "503"):
                sequence.gate(21)
            self.assertEqual(repo.call_count, 3)
        with patch.object(sequence, "repo", side_effect=RuntimeError("GitHub GET issues/21/parent: HTTP 404")) as repo:
            self.assertIsNone(sequence.parent_of(21))
            repo.assert_called_once()

    def test_requires_latest_label_to_be_applied_by_a_writer(self):
        label = {"name": "ai:develop"}
        events = [{"event": "labeled", "label": label, "actor": {"login": "writer"}}]
        with patch.object(sequence, "repo", return_value=events), patch.object(
            sequence, "can_write", side_effect=lambda actor: actor == "writer"
        ):
            self.assertTrue(sequence.authorized_label(21, label["name"]))
            events.append({"event": "unlabeled", "label": label, "actor": {"login": "writer"}})
            self.assertFalse(sequence.authorized_label(21, label["name"]))
            events.append({"event": "labeled", "label": label, "actor": {"login": "reader"}})
            self.assertFalse(sequence.authorized_label(21, label["name"]))

    def test_sequence_marker_requires_a_trusted_bot(self):
        state = {"version": 1, "parent": 10, "active": 21}
        encoded = base64.b64encode(json.dumps(state).encode()).decode()
        marker = f"<!-- agentopia-sequence:{encoded} -->"
        with patch.object(sequence, "repo", return_value=[{"user": {"login": "other"}, "body": marker}]):
            self.assertEqual(sequence.read_sequence(10), (None, None))
