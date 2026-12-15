import importlib.util
import json
import re
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("preview", Path(__file__).with_name("vercel-preview.py"))
preview = importlib.util.module_from_spec(spec)
spec.loader.exec_module(preview)
REPO = "han41858/agentopia"


class PreviewTest(unittest.TestCase):
    def setUp(self):
        self.pull = {"number": 10, "state": "open", "labels": [],
                     "head": {"repo": {"full_name": REPO, "id": 123}, "ref": "feat/test", "sha": "a" * 40}}

    def test_pr_label_and_branch_exclusions(self):
        self.pull["labels"] = [{"name": "preview"}]
        for ref, expected in [("main", False), ("ai/issue-74-claude", True)]:
            self.pull["head"]["ref"] = ref
            self.assertEqual(preview.eligible(REPO, self.pull), expected)
        self.pull["head"]["repo"]["full_name"] = "fork/agentopia"
        self.assertFalse(preview.eligible(REPO, self.pull))

    def test_labels_on_closing_issues(self):
        with patch.object(preview, "related", return_value=[1, 2]), patch.object(
            preview, "github", side_effect=["other", "preview\n"]
        ):
            self.assertTrue(preview.eligible(REPO, self.pull))
        with patch.object(preview, "related", return_value=[]):
            self.pull["body"] = "Related to #1"
            self.assertFalse(preview.eligible(REPO, self.pull))

    def test_deploy_exact_head_once(self):
        deployment = {"url": "example.vercel.app"}
        with patch.object(preview, "vercel", side_effect=[
            {"deployments": []}, deployment, {"deployments": [deployment]}
        ]) as api:
            self.assertEqual(preview.preview(self.pull), ("example.vercel.app", False))
            self.assertEqual(preview.preview(self.pull), ("example.vercel.app", True))
        self.assertEqual(api.call_count, 3)
        body = api.call_args_list[1].args[2]
        self.assertEqual(body["gitSource"]["sha"], self.pull["head"]["sha"])
        self.assertNotIn("target", body)  # Vercel defaults to preview.
        self.assertEqual(api.call_args_list[2].args[1]["meta-agentopiaPreview"],
                         body["meta"]["agentopiaPreview"])

    def test_preview_url_status_targets_deployed_head(self):
        event = {"repository": {"full_name": REPO}, "issue": {"number": 1}}
        self.pull["labels"] = [{"name": "preview"}]
        with patch.dict(preview.os.environ, {"GITHUB_EVENT_PATH": "event.json"}), patch.object(
            Path, "read_text", return_value=preview.json.dumps(event)
        ), patch.object(preview, "related", return_value=[10]), patch.object(preview, "github", side_effect=[preview.json.dumps(self.pull), ""]) as gh, patch.object(
            preview, "preview", return_value=("example.vercel.app", False)
        ), patch.object(preview, "publish_ready_preview", return_value="https://example.vercel.app"):

            self.assertEqual(preview.main(), 0)
        args = gh.call_args.args
        self.assertIn("repos/" + REPO + "/statuses/" + self.pull["head"]["sha"], args)
        self.assertIn("context=Vercel Preview URL", args)
        self.assertIn("target_url=https://example.vercel.app", args)

    def test_only_ready_matching_preview_is_published(self):
        self.pull["labels"] = [{"name": "preview"}]
        sha = self.pull["head"]["sha"]
        ready = {"projectId": preview.settings()["projectId"], "gitSource": {"sha": sha},
                 "readyState": "READY", "url": "build.vercel.app"}
        url = "https://build.vercel.app"
        with patch.object(preview, "vercel", return_value=ready), patch.object(
            preview, "github", side_effect=[json.dumps(self.pull), "[]"]
        ), patch.object(preview, "github_post", side_effect=[
            {"id": 42, "sha": sha, "environment": "agentopia-preview"}, {}
        ]) as publish:
            self.assertEqual(preview.publish_ready_preview(REPO, self.pull, "build.vercel.app"), url)
        self.assertEqual(publish.call_args_list[0].args[1]["ref"], sha)
        self.assertEqual(publish.call_args_list[1].args[1]["environment_url"], url)
        with patch.object(preview, "vercel", return_value=ready), patch.object(
            preview, "github", side_effect=[
                json.dumps(self.pull),
                json.dumps([{"id": 42, "sha": sha, "environment": "agentopia-preview"}]),
                json.dumps([{"state": "success", "environment_url": url}]),
            ],
        ), patch.object(preview, "github_post") as publish:
            self.assertEqual(preview.publish_ready_preview(REPO, self.pull, "build.vercel.app"), url)
        publish.assert_not_called()
        with patch.object(preview, "vercel", return_value={**ready, "gitSource": {"sha": "b" * 40}}), patch.object(
            preview, "github_post"
        ) as publish, self.assertRaises(RuntimeError):
            preview.publish_ready_preview(REPO, self.pull, "build.vercel.app")
        publish.assert_not_called()
        with patch.object(preview, "vercel", return_value=ready), patch.object(
            preview, "github", return_value=json.dumps({**self.pull, "head": {**self.pull["head"], "sha": "b" * 40}})
        ), patch.object(preview, "github_post") as publish:
            self.assertFalse(preview.publish_ready_preview(REPO, self.pull, "build.vercel.app"))
        publish.assert_not_called()
        with self.assertRaises(RuntimeError):
            preview.publish_ready_preview(REPO, self.pull, "vercel.app")

    def test_only_canonical_vercel_address_is_published(self):
        self.pull["labels"] = [{"name": "preview"}]
        sha = self.pull["head"]["sha"]
        ready = {"id": "dpl_123", "projectId": preview.settings()["projectId"],
                 "meta": {"githubCommitSha": sha}, "readyState": "READY",
                 "url": "build.vercel.app"}
        with patch.object(preview, "vercel", return_value=ready) as api, patch.object(
            preview, "github", side_effect=[json.dumps(self.pull), "[]"]
        ), patch.object(preview, "github_post", side_effect=[
            {"id": 42, "sha": sha, "environment": "agentopia-preview"}, {}
        ]) as publish:
            self.assertEqual(preview.publish_ready_preview(
                REPO, self.pull, "branch.vercel.app"), "https://build.vercel.app")
        api.assert_called_once_with("v13/deployments/branch.vercel.app", {})
        self.assertEqual(publish.call_args.args[1]["environment_url"], "https://build.vercel.app")

    def test_rejects_non_vercel_canonical_address(self):
        self.pull["labels"] = [{"name": "preview"}]
        sha = self.pull["head"]["sha"]
        ready = {"projectId": preview.settings()["projectId"], "gitSource": {"sha": sha},
                 "readyState": "READY", "url": "build.vercel.app.example.test"}
        with patch.object(preview, "vercel", return_value=ready), patch.object(
            preview, "github", return_value=json.dumps(self.pull)
        ), patch.object(preview, "github_post") as publish, self.assertRaises(RuntimeError):
            preview.publish_ready_preview(REPO, self.pull, "branch.vercel.app")
        publish.assert_not_called()

    def test_waiting_build_defers_publication_and_production_is_rejected(self):
        sha = self.pull["head"]["sha"]
        pending = {"projectId": preview.settings()["projectId"], "gitSource": {"sha": sha},
                   "readyState": "BUILDING"}
        with patch.object(preview.time, "monotonic", side_effect=[0, 181]), patch.object(
            preview, "vercel", return_value=pending
        ), patch.object(preview, "github_post") as publish:
            self.assertIsNone(preview.publish_ready_preview(
                REPO, self.pull, "build.vercel.app"))
        publish.assert_not_called()
        for data in ({**pending, "target": "production"}, {**pending, "projectId": "other"}):
            with self.subTest(data=data), patch.object(preview, "vercel", return_value=data), patch.object(
                preview, "github_post"
            ) as publish, self.assertRaises(RuntimeError):
                preview.publish_ready_preview(REPO, self.pull, "build.vercel.app")
            publish.assert_not_called()

    def test_vercel_callback_reuses_existing_preview_only(self):
        payload = {"project": {"id": preview.settings()["projectId"]}, "environment": "preview",
                   "git": {"sha": self.pull["head"]["sha"]}}
        event = {"sender": {"login": "vercel[bot]"}, "client_payload": payload}
        with patch.object(preview, "github", return_value=json.dumps([self.pull])) as gh:
            self.assertEqual(list(preview.requested_pulls(REPO, event)), [10])
            self.assertEqual(list(preview.requested_pulls(REPO, {**event, "sender": {"login": "other"}})), [])
            gh.assert_called_once()
        with patch.object(preview, "vercel", return_value={"deployments": []}) as api:
            self.assertEqual(preview.preview(self.pull, reuse_only=True), (None, False))
            api.assert_called_once()

    def test_workflow_run_checks_repository_and_matches_current_head(self):
        run = {"event": "pull_request", "conclusion": "success",
               "head_repository": {"full_name": REPO},
               "head_branch": "feat/test", "head_sha": self.pull["head"]["sha"]}
        event = {"workflow_run": run}
        with patch.object(preview, "github", return_value=preview.json.dumps(self.pull)) as gh:
            self.assertEqual(list(preview.requested_pulls(REPO, event)), [10])
            self.assertIn("head=han41858:feat/test", gh.call_args.args)
            run["head_sha"] = "b" * 40
            self.assertEqual(list(preview.requested_pulls(REPO, event)), [])
            run["head_repository"] = {"full_name": "fork/agentopia"}
            gh.reset_mock()
            self.assertEqual(list(preview.requested_pulls(REPO, event)), [])
            gh.assert_not_called()

    def test_missing_preview_token_is_reported_for_eligible_pr(self):
        event = {"repository": {"full_name": REPO}, "issue": {"number": 1}}
        self.pull["labels"] = [{"name": "preview"}]
        with TemporaryDirectory() as tmp:
            event_file = Path(tmp) / "event.json"
            summary = Path(tmp) / "summary.md"
            event_file.write_text(preview.json.dumps(event), encoding="utf-8")
            with patch.dict(preview.os.environ, {
                "GITHUB_EVENT_PATH": str(event_file),
                "GITHUB_STEP_SUMMARY": str(summary),
                "VERCEL_TOKEN": "",
            }), patch.object(preview, "related", return_value=[10]), patch.object(
                preview, "github", return_value=preview.json.dumps(self.pull)
            ) as gh:
                self.assertEqual(preview.main(), 1)
            self.assertIn("PR #10 · `vercel-preview` 환경의 `VERCEL_TOKEN` 누락",
                          summary.read_text(encoding="utf-8"))
            gh.assert_called_once_with(f"repos/{REPO}/pulls/10")

    def test_identifiers_come_from_the_settings_file(self):
        stored = json.loads(preview.SETTINGS.read_text(encoding="utf-8"))
        self.assertEqual(preview.settings(), stored)
        deployment = {"url": "example.vercel.app"}
        with patch.object(preview, "vercel", side_effect=[{"deployments": []}, deployment]) as api:
            preview.preview(self.pull)
        self.assertEqual(api.call_args_list[0].args[1]["projectId"], stored["projectId"])
        self.assertEqual(api.call_args_list[1].args[2]["project"], stored["projectId"])
        with patch.dict(preview.os.environ, {"VERCEL_TOKEN": "token"}), patch.object(
            preview, "urlopen", side_effect=RuntimeError("stop")
        ) as opened, self.assertRaises(RuntimeError):
            preview.vercel("v6/deployments", {})
        self.assertIn("teamId=" + stored["teamId"], opened.call_args.args[0].full_url)

    def test_missing_identifier_is_an_error(self):
        for content in ['{"projectId": "prj_1"}', '{"projectId": "prj_1", "teamId": ""}', "[]"]:
            with TemporaryDirectory() as tmp:
                file = Path(tmp) / "vercel-project.json"
                file.write_text(content, encoding="utf-8")
                preview.settings.cache_clear()
                try:
                    with patch.object(preview, "SETTINGS", file), self.assertRaises(RuntimeError):
                        preview.main()
                finally:
                    preview.settings.cache_clear()

    def test_identifiers_are_not_repeated_in_scripts(self):
        root = Path(__file__).resolve().parents[2]
        stored = json.loads(preview.SETTINGS.read_text(encoding="utf-8"))
        for file in Path(__file__).parent.rglob("*"):
            if file.suffix in {".py", ".mjs", ".sh"}:
                text = file.read_text(encoding="utf-8")
                self.assertIsNone(re.search(r"\b(?:prj|team)_[A-Za-z0-9]{12,}", text), file.name)
        # A job condition cannot read a file, so the release workflow repeats the project.
        release = (root / ".github/workflows/production-release.yml").read_text(encoding="utf-8")
        self.assertEqual(re.findall(r"client_payload\.project\.id == '([^']+)'", release),
                         [stored["projectId"]])
