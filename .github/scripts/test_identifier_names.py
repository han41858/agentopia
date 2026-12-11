"""The identifier names listed in docs/development.md match the files that define and use them."""
import importlib.util
import itertools
import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WORKFLOWS = ROOT / ".github/workflows"


def read(path):
    return (ROOT / path).read_text(encoding="utf-8")


def listed():
    """Rows of the identifier table as (kind, name, defining file, referring files)."""
    section = read("docs/development.md").split("## 식별자로 쓰는 이름\n", 1)[1].split("\n## ", 1)[0]
    rows = []
    for line in section.splitlines():
        cells = [cell.strip() for cell in line.strip().strip("|").split("|")]
        if len(cells) != 4 or not cells[1].startswith("`"):
            continue
        kind, name, source, users = cells
        rows.append((kind, name.strip("`"), re.findall(r"`([^`]+)`", source), re.findall(r"`([^`]+)`", users)))
    return rows


def names(kind):
    return [name for row_kind, name, _, _ in listed() if row_kind == kind]


def workflow_name(text):
    return re.search(r"^name: (.+)$", text, re.M)[1].strip("'\"")


class IdentifierNamesTest(unittest.TestCase):
    def test_table_lists_every_kind(self):
        self.assertEqual({kind for kind, *_ in listed()}, {"workflow_run 대상", "필수 검사", "실행 제목", "Step 이름"})

    def test_listed_files_contain_the_name(self):
        for kind, name, source, users in listed():
            # The run title is fixed only up to the issue number.
            text = name.removesuffix(" #<번호>")
            self.assertTrue(users, name)
            for path in [*source, *users]:
                with self.subTest(name=name, path=path):
                    self.assertIn(text, read(path))

    def test_workflow_run_targets(self):
        triggers = {}
        for file in sorted(WORKFLOWS.glob("*.yml")):
            block = re.search(r"^  workflow_run:\n    workflows: \[([^\]\n]*)\]$", file.read_text(encoding="utf-8"), re.M)
            if block:
                triggers[f".github/workflows/{file.name}"] = [item.strip().strip("'\"") for item in block[1].split(",")]
            else:
                self.assertNotIn("workflow_run:", re.sub(r"github\.event\.workflow_run", "", file.read_text(encoding="utf-8")),
                                 file.name)
        documented = {}
        for kind, name, source, users in listed():
            if kind != "workflow_run 대상":
                continue
            for user in users:
                documented.setdefault(user, []).append(name)
            # A current name is the `name` of the workflow that defines it.
            for path in source:
                self.assertEqual(workflow_name(read(path)), name)
        self.assertEqual({user: sorted(items) for user, items in triggers.items()},
                         {user: sorted(items) for user, items in documented.items()})
        current = {workflow_name(file.read_text(encoding="utf-8")) for file in WORKFLOWS.glob("*.yml")}
        for items in triggers.values():
            self.assertTrue(current & set(items))

    def test_required_checks(self):
        required = names("필수 검사")
        rules = json.loads(read(".github/rulesets/main.json"))["rules"]
        contexts = [check["context"] for rule in rules if rule["type"] == "required_status_checks"
                    for check in rule["parameters"]["required_status_checks"]]
        self.assertEqual(sorted(contexts), sorted(required))
        jobs = re.findall(r"^    name: (.+)$", read(".github/workflows/ci.yml"), re.M)
        self.assertLessEqual(set(required), set(jobs))
        spec = importlib.util.spec_from_file_location("completion", ROOT / ".github/scripts/ai-completion.py")
        completion = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(completion)
        self.assertLessEqual(set(required), completion.CI_BUILD_JOBS | completion.CI_UI_JOBS)

    def test_step_names(self):
        spec = importlib.util.spec_from_file_location("report", ROOT / ".github/scripts/automation_report.py")
        report = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(report)
        steps = []
        for kind, name, source, _ in listed():
            if kind != "Step 이름":
                continue
            (path,) = source
            # A listed name is the `name` of a step in the workflow that defines it.
            self.assertRegex(read(path), rf"(?m)^      (?:- |  )name: {re.escape(name)}$")
            steps.append(name)
        self.assertTrue(steps)

        def skipped(conclusions):
            job = {"steps": [{"name": name, "conclusion": conclusion} for name, conclusion in conclusions.items()]}
            return report.gate_skipped([job])

        # The report recognises a skipped gate from the listed steps alone, and needs every one of them.
        matches = [dict(zip(steps, conclusions))
                   for conclusions in itertools.product(("success", "skipped"), repeat=len(steps))
                   if skipped(dict(zip(steps, conclusions)))]
        self.assertEqual(len(matches), 1)
        for missing in steps:
            with self.subTest(missing=missing):
                self.assertFalse(skipped({name: value for name, value in matches[0].items() if name != missing}))

    def test_run_titles_carry_the_issue_number(self):
        spec = importlib.util.spec_from_file_location("report", ROOT / ".github/scripts/automation_report.py")
        report = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(report)
        for kind, name, source, users in listed():
            if kind != "실행 제목":
                continue
            self.assertTrue(name.endswith(" · 이슈 #<번호>"), name)
            (path,) = source
            run_name = re.search(r"^run-name: (.+)$", read(path), re.M)[1].strip("'\"")
            # The issue number is the only expression and ends the title.
            title = re.sub(r"\$\{\{[^}]*\}\}$", "123", run_name)
            self.assertEqual(title, name.replace("<번호>", "123"))
            if ".github/scripts/automation_report.py" in users:
                self.assertEqual(report.RUN_TITLE.fullmatch(title)[1], "123")
            if "server/model.ts" in users:
                prefix = re.escape(name.removesuffix(" #<번호>"))
                self.assertRegex(read("server/model.ts"), prefix + r"\) #\(")


if __name__ == "__main__":
    unittest.main()
