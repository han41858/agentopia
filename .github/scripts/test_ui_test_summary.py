import importlib.util
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("ui_summary", Path(__file__).with_name("ui_test_summary.py"))
ui_summary = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ui_summary)


def outcome(status, *results):
    return {"status": status, "results": [
        {"retry": retry, "status": result, **({"error": {"message": f"\x1b[31mError: {result}\x1b[39m\nstack"}}
                                               if result == "failed" else {})}
        for retry, result in enumerate(results)
    ]}


def report(root):
    spec_file = {
        "title": "settings.spec.ts",
        "file": "settings.spec.ts",
        "specs": [],
        "suites": [{
            "title": "표시 모드",
            "file": "settings.spec.ts",
            "specs": [
                {"title": "재시도에서 통과", "file": "settings.spec.ts", "line": 4,
                 "tests": [outcome("flaky", "failed", "passed")]},
                {"title": "재시도에서도 실패", "file": "settings.spec.ts", "line": 9,
                 "tests": [outcome("unexpected", "failed", "failed")]},
                {"title": "통과", "file": "settings.spec.ts", "line": 14,
                 "tests": [outcome("expected", "passed")]},
            ],
        }],
    }
    return {"config": {"rootDir": f"{root}/e2e"}, "suites": [spec_file]}


class SummaryTest(unittest.TestCase):
    def run_main(self, data):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        root = Path(folder.name)
        path = root / "results.json"
        if data is not None:
            path.write_text(json.dumps(data), encoding="utf-8")
        env = {"GITHUB_STEP_SUMMARY": str(root / "summary.md"), "GITHUB_OUTPUT": str(root / "output")}
        with patch.dict(os.environ, env), patch("builtins.print"):
            ui_summary.main(str(path))
        summary = root / "summary.md"
        return (summary.read_text(encoding="utf-8") if summary.exists() else "",
                (root / "output").read_text(encoding="utf-8"))

    def test_lists_flaky_and_failed_tests(self):
        flaky, failed, passed = ui_summary.collect(report("/work"), "/work")
        self.assertEqual([name for name, _ in flaky], ["e2e/settings.spec.ts:4 › 표시 모드 › 재시도에서 통과"])
        self.assertEqual([name for name, _ in failed], ["e2e/settings.spec.ts:9 › 표시 모드 › 재시도에서도 실패"])
        self.assertEqual([name for name, _ in passed], ["e2e/settings.spec.ts:14 › 표시 모드 › 통과"])
        self.assertEqual(ui_summary.first_error(flaky[0][1]), "Error: failed")

    def test_marks_flaky_in_summary_and_output(self):
        summary, output = self.run_main(report(os.getcwd()))
        self.assertIn("재시도에서 통과한 테스트 (flaky): 1개", summary)
        self.assertIn("- e2e/settings.spec.ts:4 › 표시 모드 › 재시도에서 통과: Error: failed", summary)
        self.assertIn("재시도에서도 실패한 테스트: 1개", summary)
        self.assertEqual(output, "flaky=true\n")

    def test_passing_run_is_not_flaky(self):
        data = report(os.getcwd())
        data["suites"][0]["suites"][0]["specs"] = data["suites"][0]["suites"][0]["specs"][2:]
        summary, output = self.run_main(data)
        self.assertIn("첫 실행에서 통과했습니다", summary)
        self.assertEqual(output, "flaky=false\n")

    def test_run_error_is_not_reported_as_passing(self):
        # 웹 서버가 시작되지 않으면 테스트 없이 최상위 errors만 남습니다.
        data = {"config": {"rootDir": f"{os.getcwd()}/e2e"}, "suites": [], "errors": [
            {"message": "\x1b[31mError: Process from config.webServer was not able to start.\x1b[39m\nstack"},
        ]}
        summary, output = self.run_main(data)
        self.assertIn("테스트 밖에서 발생한 실행 오류: 1개", summary)
        self.assertIn("- Error: Process from config.webServer was not able to start.", summary)
        self.assertIn("실행된 UI 테스트가 없습니다.", summary)
        self.assertNotIn("통과했습니다", summary)
        self.assertEqual(output, "flaky=false\n")

    def test_run_error_with_passing_tests_is_not_reported_as_passing(self):
        data = report(os.getcwd())
        data["suites"][0]["suites"][0]["specs"] = data["suites"][0]["suites"][0]["specs"][2:]
        data["errors"] = [{"message": "Error: worker process exited unexpectedly"}]
        summary, _ = self.run_main(data)
        self.assertIn("테스트 밖에서 발생한 실행 오류: 1개", summary)
        self.assertNotIn("통과했습니다", summary)

    def test_empty_run_is_not_reported_as_passing(self):
        data = report(os.getcwd())
        data["suites"][0]["suites"][0]["specs"] = []
        summary, output = self.run_main(data)
        self.assertIn("실행된 UI 테스트가 없습니다.", summary)
        self.assertNotIn("통과했습니다", summary)
        self.assertEqual(output, "flaky=false\n")

    def test_missing_report_is_not_flaky(self):
        summary, output = self.run_main(None)
        self.assertEqual(summary, "")
        self.assertEqual(output, "flaky=false\n")


if __name__ == "__main__":
    unittest.main()
