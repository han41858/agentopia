import importlib.util
from pathlib import Path
import subprocess
import unittest
from unittest.mock import patch

from issue_journal import GitHubError, api

spec = importlib.util.spec_from_file_location(
    "development_failure", Path(__file__).with_name("report-development-failure.py")
)
reporter = importlib.util.module_from_spec(spec)
spec.loader.exec_module(reporter)


class DevelopmentFailureTest(unittest.TestCase):
    @patch.object(reporter, "checkpoint", return_value=(None, None))
    @patch.object(reporter, "repo")
    def test_reports_once_per_attempt_without_recovery_marker(self, repo, checkpoint):
        comments = []

        def respond(path, *, method="GET", pages=False, body=None):
            if method == "POST":
                comments.append({"user": {"login": "github-actions[bot]"}, "body": body})
            elif pages:
                return comments
            else:
                return {"state": "open"}

        repo.side_effect = respond
        reporter.report("412", "123", "1", "review", "403")
        reporter.report("412", "123", "1", "review", "403")
        reporter.report("412", "123", "2", "dependencies", "")
        self.assertEqual(len(comments), 2)
        self.assertIn("HTTP 403", comments[0]["body"])
        self.assertIn("/runs/123/attempts/1", comments[0]["body"])
        self.assertNotIn("agentopia-ai-state", comments[0]["body"])
        self.assertIn("의존성 설치", comments[1]["body"])

    @patch.object(reporter, "checkpoint")
    @patch.object(reporter, "repo", return_value={"state": "open"})
    def test_keeps_failure_already_recorded_for_same_attempt(self, repo, checkpoint):
        checkpoint.return_value = (None, {"runId": 123, "attempt": 1, "status": "failed"})
        reporter.report("412", "123", "1", "review", "")
        repo.assert_called_once_with("issues/412")


class GitHubDiagnosticTest(unittest.TestCase):
    def test_exposes_known_message_without_echoing_response_data(self):
        for stdout, stderr, expected in [
            ('{"message":"Resource not accessible by integration: secret"}',
             "gh: request failed (HTTP 403)", "Resource not accessible by integration"),
            ("", "gh: You have exceeded a secondary rate limit. secret (HTTP 403)",
             "You have exceeded a secondary rate limit"),
            ('{"message":"Repository rule violations found for refs/heads/secret"}',
             "gh: request failed (HTTP 403)", "Repository rule violations found"),
            ("", "gh: Pull Request is still a draft (HTTP 403)", "Pull Request is still a draft"),
            ('{"message":"attacker supplied secret"}', "gh: secret (HTTP 403)", ""),
        ]:
            with self.subTest(expected=expected), patch(
                "issue_journal.subprocess.run",
                return_value=subprocess.CompletedProcess([], 1, stdout, stderr),
            ):
                with self.assertRaises(GitHubError) as caught:
                    api("repos/example/project/pulls/1/merge?secret=value", method="PUT")
                diagnostic = str(caught.exception)
                self.assertIn("HTTP 403", diagnostic)
                self.assertNotIn("secret", diagnostic)
                if expected:
                    self.assertTrue(diagnostic.endswith(expected))
