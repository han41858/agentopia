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
BOT = {"id": 41898282, "login": "github-actions[bot]", "type": "Bot"}
RUN_ENV = {"GITHUB_RUN_ID": "17", "GITHUB_RUN_ATTEMPT": "1"}


class PreviewTest(unittest.TestCase):
    def setUp(self):
        self.pull = {"number": 10, "state": "open", "labels": [],
                     "base": {"repo": {"default_branch": "main"}},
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
        event = {"repository": {"full_name": REPO}, "issue": {"number": 1},
                 "action": "labeled", "label": {"name": "preview"}, "sender": {"login": "writer"}}
        self.pull["labels"] = [{"name": "preview"}]
        with patch.dict(preview.os.environ, {"GITHUB_EVENT_PATH": "event.json"}), patch.object(
            Path, "read_text", return_value=preview.json.dumps(event)
        ), patch.object(preview, "related", return_value=[10]), patch.object(preview, "github", side_effect=['{"permission":"write"}', preview.json.dumps(self.pull), ""]) as gh, patch.object(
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
        ready = {"id": "dpl_123", "projectId": preview.settings()["projectId"],
                 "gitSource": {"sha": sha}, "readyState": "READY", "url": "agentopia-a1b2c3d4e-han41858.vercel.app"}
        release = {"id": 42, "sha": sha, "environment": "agentopia-preview",
                   "production_environment": False, "creator": BOT}
        url = "https://agentopia-a1b2c3d4e-han41858.vercel.app"
        records = []
        with patch.dict(preview.os.environ, RUN_ENV), patch.object(preview, "vercel", return_value=ready) as api, patch.object(
            preview, "github", side_effect=[json.dumps(self.pull), "[]"]
        ), patch.object(preview, "github_post", side_effect=[release, {"id": 31}]) as publish:
            self.assertEqual(preview.publish_ready_preview(REPO, self.pull, "alias.vercel.app", records), url)
        api.assert_called_once_with("v13/deployments/alias.vercel.app", {})
        self.assertEqual(publish.call_args_list[0].args[1]["ref"], sha)
        status = publish.call_args_list[1].args[1]
        self.assertEqual(status["environment_url"], url)
        self.assertEqual(status["environment"], "agentopia-preview")
        self.assertEqual(status["log_url"], f"https://github.com/{REPO}/actions/runs/17")
        self.assertEqual(json.loads(records[0]["record"]), [
            REPO, 10, sha, "agentopia-preview", preview.settings()["projectId"],
            "dpl_123", url, 42, 31, 17, 1,
        ])
        for mismatch in ({"gitSource": {"sha": "b" * 40}}, {"projectId": "other"}):
            with patch.object(preview, "vercel", return_value={**ready, **mismatch}), patch.object(
                preview, "github_post"
            ) as publish, self.assertRaises(RuntimeError):
                preview.publish_ready_preview(REPO, self.pull, "agentopia-a1b2c3d4e-han41858.vercel.app", [])
            publish.assert_not_called()
        with patch.object(preview, "vercel", return_value=ready), patch.object(
            preview, "github", return_value=json.dumps({**self.pull, "head": {**self.pull["head"], "sha": "b" * 40}})
        ), patch.object(preview, "github_post") as publish:
            self.assertFalse(preview.publish_ready_preview(REPO, self.pull, "agentopia-a1b2c3d4e-han41858.vercel.app", []))
        publish.assert_not_called()

    def test_evidence_matches_common_engine_documented_example(self):
        pull = {"number": 8, "head": {"sha": "a" * 40}}
        url = "https://sample-app-a1b2c3d4e-demo-team.vercel.app"
        with patch.object(preview, "DEPLOYMENT_ENVIRONMENT", "app-preview"), patch.object(
            preview, "settings", return_value={"projectId": "prj_123"}
        ):
            proof = preview.evidence("example/manual", pull, "dpl_test", url, {"id": 21}, {"id": 31}, 17, 1)
        self.assertEqual(proof["name"],
                         "ai-preview-v1-dpl_test-22b184a8ec81b63af4c005b0813ad685555853912c18175e560d143bdb7be46e")

    def test_reuse_requires_current_unexpired_evidence(self):
        self.pull["labels"] = [{"name": "preview"}]
        sha = self.pull["head"]["sha"]
        ready = {"id": "dpl_123", "projectId": preview.settings()["projectId"],
                 "gitSource": {"sha": sha}, "readyState": "READY", "url": "agentopia-a1b2c3d4e-han41858.vercel.app"}
        release = {"id": 42, "sha": sha, "environment": "agentopia-preview",
                   "production_environment": False, "creator": BOT}
        url = "https://agentopia-a1b2c3d4e-han41858.vercel.app"
        status = {"id": 31, "state": "success", "environment": "agentopia-preview",
                  "environment_url": url, "creator": BOT,
                  "log_url": f"https://github.com/{REPO}/actions/runs/9"}
        run_repo = {"full_name": REPO, "id": 123}
        run = {"id": 9, "run_attempt": 1, "event": "workflow_run", "head_branch": "main",
               "status": "completed", "conclusion": "success", "path": ".github/workflows/" + preview.settings()["preview"]["workflow"],
               "head_sha": "b" * 40, "repository": run_repo, "head_repository": run_repo}
        record = preview.evidence(REPO, self.pull, "dpl_123", url, release, status, 9, 1)
        artifact = {"id": 5, "name": record["name"], "expired": False,
                    "expires_at": "2099-01-01T00:00:00Z",
                    "workflow_run": {"id": 9, "repository_id": 123, "head_repository_id": 123,
                                     "head_branch": "main", "head_sha": run["head_sha"]}}
        for artifacts, reusable in [
            ([artifact], True),
            ([], False),
            ([{**artifact, "expired": True}], False),
            ([{**artifact, "expires_at": "2020-01-01T00:00:00Z"}], False),
            ([{**artifact, "name": "ai-preview-v1-dpl_123-" + "0" * 64}], False),
        ]:
            with self.subTest(reusable=reusable, artifacts=artifacts), patch.dict(preview.os.environ, RUN_ENV), patch.object(
                preview, "vercel", return_value=ready
            ), patch.object(preview, "github", side_effect=[
                json.dumps(self.pull), json.dumps([release]), json.dumps([status]), json.dumps(run),
                "\n".join(map(json.dumps, artifacts)),
            ]), patch.object(preview, "github_post", return_value={"id": 32}) as publish:
                records = []
                self.assertEqual(preview.publish_ready_preview(REPO, self.pull, "agentopia-a1b2c3d4e-han41858.vercel.app", records), url)
                if reusable:
                    publish.assert_not_called()
                    self.assertEqual(records, [])
                else:
                    publish.assert_called_once()
                    self.assertIn("/deployments/42/statuses", publish.call_args.args[0])
                    self.assertEqual(json.loads(records[0]["record"])[8], 32)

    def test_rejects_non_vercel_canonical_address(self):
        self.pull["labels"] = [{"name": "preview"}]
        sha = self.pull["head"]["sha"]
        ready = {"projectId": preview.settings()["projectId"], "gitSource": {"sha": sha},
                 "readyState": "READY", "url": "agentopia-a1b2c3d4e-han41858.vercel.app.example.test"}
        with patch.object(preview, "vercel", return_value=ready), patch.object(
            preview, "github", return_value=json.dumps(self.pull)
        ), patch.object(preview, "github_post") as publish, self.assertRaises(RuntimeError):
            preview.publish_ready_preview(REPO, self.pull, "branch.vercel.app", [])
        publish.assert_not_called()

    def test_waiting_build_defers_publication_and_production_is_rejected(self):
        sha = self.pull["head"]["sha"]
        pending = {"projectId": preview.settings()["projectId"], "gitSource": {"sha": sha},
                   "readyState": "BUILDING"}
        with patch.object(preview.time, "monotonic", side_effect=[0, 181]), patch.object(
            preview, "vercel", return_value=pending
        ), patch.object(preview, "github_post") as publish:
            self.assertIsNone(preview.publish_ready_preview(
                REPO, self.pull, "agentopia-a1b2c3d4e-han41858.vercel.app", []))
        publish.assert_not_called()
        for data in ({**pending, "target": "production"}, {**pending, "projectId": "other"}):
            with self.subTest(data=data), patch.object(preview, "vercel", return_value=data), patch.object(
                preview, "github_post"
            ) as publish, self.assertRaises(RuntimeError):
                preview.publish_ready_preview(REPO, self.pull, "agentopia-a1b2c3d4e-han41858.vercel.app", [])
            publish.assert_not_called()

    def test_issue_preview_label_requires_write_permission(self):
        event = {"issue": {"number": 1}, "action": "labeled",
                 "label": {"name": "preview"}, "sender": {"login": "reader"}}
        with patch.object(preview, "github", return_value='{"permission":"read"}') as gh, patch.object(
            preview, "related"
        ) as related:
            self.assertEqual(list(preview.requested_pulls(REPO, event)), [])
            related.assert_not_called()
        gh.assert_called_once_with(f"repos/{REPO}/collaborators/reader/permission", missing_ok=True)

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
        event = {"repository": {"full_name": REPO}, "issue": {"number": 1},
                 "action": "labeled", "label": {"name": "preview"}, "sender": {"login": "writer"}}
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
                preview, "github", side_effect=['{"permission":"write"}', preview.json.dumps(self.pull)]
            ) as gh:
                self.assertEqual(preview.main(), 1)
            self.assertIn("PR #10 · `vercel-preview` 환경의 `VERCEL_TOKEN` 누락",
                          summary.read_text(encoding="utf-8"))
            self.assertEqual(gh.call_args.args, (f"repos/{REPO}/pulls/10",))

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
