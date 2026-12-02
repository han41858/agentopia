"""Summarize the Playwright JSON report: flaky and failed UI tests."""

import json
import os
import re
import sys

ANSI = re.compile(r"\x1b\[[0-9;]*m")


def collect(report, cwd):
    """Return (flaky, failed, passed) as lists of ("path:line › title", test) pairs."""
    root = report.get("config", {}).get("rootDir", cwd)
    groups = {"flaky": [], "unexpected": [], "expected": []}

    def walk(suite, titles):
        for spec in suite.get("specs", []):
            path = os.path.relpath(os.path.join(root, spec["file"]), cwd)
            name = " › ".join([*titles, spec["title"]])
            for test in spec.get("tests", []):
                if test.get("status") in groups:
                    groups[test["status"]].append((f"{path}:{spec['line']} › {name}", test))
        for child in suite.get("suites", []):
            walk(child, [*titles, child["title"]])

    # 파일 단위 스위트의 제목은 파일 이름이므로 제목 경로에서 뺍니다.
    for suite in report.get("suites", []):
        walk(suite, [])
    return groups["flaky"], groups["unexpected"], groups["expected"]


def first_line(message):
    lines = ANSI.sub("", message or "").strip().splitlines()
    return lines[0][:200] if lines else ""


def first_error(test):
    for result in test.get("results", []):
        message = (result.get("error") or {}).get("message")
        if message:
            return first_line(message)
    return ""


def summary(errors, flaky, failed, passed):
    lines = ["## UI test"]
    # 웹 서버 시작 오류처럼 테스트 밖에서 난 오류나 실행된 테스트가 없는 보고서는
    # 통과로 표시하지 않습니다.
    if errors:
        lines += ["", f"### 테스트 밖에서 발생한 실행 오류: {len(errors)}개", ""]
        lines += [f"- {first_line(error.get('message'))}" for error in errors]
    if not flaky and not failed and not passed:
        lines += ["", "실행된 UI 테스트가 없습니다."]
    elif not errors and not flaky and not failed:
        lines.append("모든 UI 테스트가 첫 실행에서 통과했습니다.")
    if flaky:
        lines += ["", f"### 재시도에서 통과한 테스트 (flaky): {len(flaky)}개", "",
                  "첫 실행에서 실패했지만 재시도에서 통과해 작업은 성공으로 끝납니다. "
                  "첫 실행의 기록은 `ui-test-results` 결과물에 있습니다.", ""]
        lines += [f"- {name}: {first_error(test)}" for name, test in flaky]
    if failed:
        lines += ["", f"### 재시도에서도 실패한 테스트: {len(failed)}개", ""]
        lines += [f"- {name}: {first_error(test)}" for name, test in failed]
    return "\n".join(lines) + "\n"


def main(path):
    try:
        with open(path, encoding="utf-8") as file:
            report = json.load(file)
    except FileNotFoundError:
        # 테스트가 시작되기 전에 실패하면 보고서가 없습니다. 실패는 앞 단계에 남습니다.
        print(f"No Playwright report at {path}.")
        report = None
    flaky, failed, passed = collect(report, os.getcwd()) if report else ([], [], [])
    text = summary(report.get("errors", []), flaky, failed, passed) if report else ""
    print(text, end="")
    if text and (target := os.environ.get("GITHUB_STEP_SUMMARY")):
        with open(target, "a", encoding="utf-8") as output:
            output.write(text)
    if target := os.environ.get("GITHUB_OUTPUT"):
        with open(target, "a", encoding="utf-8") as output:
            output.write(f"flaky={'true' if flaky else 'false'}\n")


if __name__ == "__main__":
    main(sys.argv[1])
