"""Request a Vercel Git-source preview without checking out the PR."""
import hashlib
import json
import os
import re
import time
import subprocess
import sys
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

# The Vercel project and team identifiers are kept in this one file.
SETTINGS = Path(__file__).resolve().parents[1] / "vercel-project.json"


@lru_cache(maxsize=None)
def settings():
    values = json.loads(SETTINGS.read_text(encoding="utf-8"))
    for name in ("projectId", "teamId"):
        value = values.get(name) if isinstance(values, dict) else None
        if not isinstance(value, str) or not value.strip():
            # A missing identifier is an error. No default is substituted.
            raise RuntimeError(f"Missing {name} in .github/{SETTINGS.name}.")
    return values


def github(*args):
    return subprocess.check_output(["gh", "api", *args], text=True)


def related(repo, number, *, from_issue):
    owner, name = repo.split("/")
    if from_issue:
        node, connection = "issue", "closedByPullRequestsReferences"
    else:
        node, connection = "pullRequest", "closingIssuesReferences"
    query = f"""
      query($owner:String!, $name:String!, $number:Int!, $endCursor:String) {{
        repository(owner:$owner,name:$name) {{
          {node}(number:$number) {{ {connection}(first:100,after:$endCursor) {{
            nodes {{ number repository {{ nameWithOwner }} }} pageInfo {{ hasNextPage endCursor }}
          }} }}
        }}
      }}"""
    rows = github("graphql", "--paginate", "-f", f"query={query}", "-F",
                  f"number={number}", "-f", f"owner={owner}", "-f", f"name={name}",
                  "--jq", f".data.repository.{node}.{connection}.nodes[] | @json")
    for line in rows.splitlines():
        item = json.loads(line)
        if item["repository"]["nameWithOwner"].casefold() == repo.casefold():
            yield item["number"]


def eligible(repo, pull):
    head = pull["head"]
    if (pull["state"] != "open" or not head["repo"] or head["repo"]["full_name"] != repo
            or head["ref"] == "main"):
        return False
    if any(label["name"] == "preview" for label in pull["labels"]):
        return True
    for number in related(repo, pull["number"], from_issue=False):
        labels = github(f"repos/{repo}/issues/{number}/labels?per_page=100", "--paginate", "--jq", ".[].name")
        if "preview" in labels.splitlines():
            return True
    return False


class MissingVercelToken(RuntimeError):
    pass


def vercel(path, params, body=None):
    token = os.environ.get("VERCEL_TOKEN")
    if not token:
        raise MissingVercelToken(
            "Missing VERCEL_TOKEN in the GitHub Actions vercel-preview environment."
        )
    url = "https://api.vercel.com/" + path + "?" + urlencode({"teamId": settings()["teamId"], **params})
    request = Request(url, data=json.dumps(body).encode() if body else None,
                      headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"})
    with urlopen(request, timeout=30) as response:
        return json.load(response)


def preview(pull, *, reuse_only=False):
    head = pull["head"]
    project = settings()["projectId"]
    key = f"{pull['number']}-{head['sha']}"
    existing = vercel("v6/deployments", {"projectId": project, "meta-agentopiaPreview": key,
                                         "state": "QUEUED,INITIALIZING,BUILDING,READY", "limit": 1})
    if existing["deployments"]:
        deployment = existing["deployments"][0]
    elif reuse_only:
        return None, False
    else:
        deployment = vercel("v13/deployments", {}, {
            "name": "agentopia", "project": project,
            "gitSource": {"type": "github", "repoId": head["repo"]["id"],
                          "ref": head["ref"], "sha": head["sha"]},
            "meta": {"agentopiaPreview": key},
        })
    return deployment["url"], bool(existing["deployments"])


DEPLOYMENT_ENVIRONMENT = "agentopia-preview"


def github_post(path, body):
    return json.loads(subprocess.check_output(
        ["gh", "api", "--method", "POST", path, "--input", "-"],
        input=json.dumps(body), text=True, timeout=30,
    ))


def vercel_preview_host(value):
    if not isinstance(value, str) or not re.fullmatch(r"[a-z0-9-]+\.vercel\.app", value):
        raise RuntimeError("Vercel 배포 주소를 확인할 수 없습니다.")
    return value


def actions_bot(creator):
    return ((creator or {}).get("id") == 41898282
            and creator.get("login") == "github-actions[bot]"
            and creator.get("type") == "Bot")


def artifact_name(record):
    encoded = json.dumps(record, separators=(",", ":"), ensure_ascii=False).encode()
    return f"ai-preview-v1-{record[5]}-{hashlib.sha256(encoded).hexdigest()}"


def verification_record(repo, pull, deployment, url, release, status, run_id, attempt):
    return [repo, pull["number"], pull["head"]["sha"], DEPLOYMENT_ENVIRONMENT,
            deployment["projectId"], deployment["id"], url, release["id"], status["id"],
            run_id, attempt]


def valid_previous_proof(repo, pull, deployment, url, release, status):
    if (status.get("state") != "success" or status.get("environment_url") != url
            or status.get("environment") != DEPLOYMENT_ENVIRONMENT
            or not actions_bot(status.get("creator"))):
        return False
    match = re.fullmatch(rf"https://github\.com/{re.escape(repo)}/actions/runs/([1-9][0-9]*)",
                         status.get("log_url") or "")
    if not match:
        return False
    run_id = int(match[1])
    path = f"repos/{repo}/actions/runs/{run_id}"
    run = json.loads(github(path))
    repository = run.get("repository") or {}
    head_repository = run.get("head_repository") or {}
    if (run.get("id") != run_id or run.get("status") != "completed"
            or run.get("conclusion") != "success" or run.get("head_branch") != "main"
            or run.get("path") != ".github/workflows/vercel-preview.yml"
            or run.get("event") not in {"issues", "workflow_run", "repository_dispatch"}
            or not run.get("run_attempt") or not repository.get("id")
            or repository.get("full_name") != repo or head_repository.get("full_name") != repo
            or head_repository.get("id") != repository["id"]):
        return False
    expected = artifact_name(verification_record(
        repo, pull, deployment, url, release, status, run_id, run["run_attempt"]))
    pages = json.loads(github(f"{path}/artifacts?per_page=100", "--paginate", "--slurp"))
    matches = 0
    for page in pages:
        for artifact in page["artifacts"]:
            source = artifact.get("workflow_run") or {}
            if (artifact.get("name") != expected or not artifact.get("id")
                    or artifact.get("expired") is not False
                    or source.get("id") != run_id
                    or source.get("repository_id") != repository["id"]
                    or source.get("head_repository_id") != repository["id"]
                    or source.get("head_branch") != run["head_branch"]
                    or source.get("head_sha") != run["head_sha"]):
                continue
            try:
                if datetime.fromisoformat(artifact["expires_at"]) > datetime.now(timezone.utc):
                    matches += 1
            except (KeyError, ValueError, TypeError):
                continue
    return matches == 1


def publish_ready_preview(repo, pull, deployment_host, proofs):
    deployment_host = vercel_preview_host(deployment_host)
    sha = pull["head"]["sha"]
    project = settings()["projectId"]
    deadline = time.monotonic() + 180
    while True:
        deployment = vercel(f"v13/deployments/{deployment_host}", {})
        metadata = deployment.get("meta", {})
        source = deployment.get("gitSource") or {}
        if (deployment.get("projectId") != project
                or (source.get("sha") or metadata.get("githubCommitSha")) != sha
                or deployment.get("target") == "production"):
            raise RuntimeError("프리뷰의 프로젝트·커밋·배포 대상을 확인할 수 없습니다.")
        state = deployment.get("readyState")
        if state == "READY":
            break
        if state not in {"QUEUED", "INITIALIZING", "BUILDING"}:
            raise RuntimeError("현재 커밋의 성공한 프리뷰를 확인할 수 없습니다.")
        if time.monotonic() >= deadline:
            return None
        time.sleep(5)

    latest = json.loads(github(f"repos/{repo}/pulls/{pull['number']}"))
    if latest["head"]["sha"] != sha or not eligible(repo, latest):
        return False
    # Use the deployment's canonical URL, even when lookup used an alias.
    url = "https://" + vercel_preview_host(deployment.get("url"))
    if not re.fullmatch(r"dpl_[a-zA-Z0-9]+", deployment.get("id") or ""):
        raise RuntimeError("Vercel 배포 ID를 확인할 수 없습니다.")
    query = urlencode({"sha": sha, "environment": DEPLOYMENT_ENVIRONMENT, "per_page": 1})
    existing = json.loads(github(f"repos/{repo}/deployments?{query}"))
    release = existing[0] if existing else None
    if (release and release.get("sha") == sha
            and release.get("environment") == DEPLOYMENT_ENVIRONMENT
            and release.get("production_environment") is False
            and actions_bot(release.get("creator"))):
        statuses = json.loads(github(
            f"repos/{repo}/deployments/{release['id']}/statuses?per_page=1"
        ))
        if statuses and valid_previous_proof(repo, pull, deployment, url, release, statuses[0]):
            return url
    else:
        release = github_post(f"repos/{repo}/deployments", {
            "ref": sha, "environment": DEPLOYMENT_ENVIRONMENT, "auto_merge": False,
            "required_contexts": [], "transient_environment": True,
            "production_environment": False,
        })
    if release.get("sha") != sha or release.get("environment") != DEPLOYMENT_ENVIRONMENT:
        raise RuntimeError("GitHub Deployment에 현재 커밋이 기록되지 않았습니다.")
    run_id = int(os.environ["GITHUB_RUN_ID"])
    attempt = int(os.environ["GITHUB_RUN_ATTEMPT"])
    status = github_post(f"repos/{repo}/deployments/{release['id']}/statuses", {
        "state": "success", "environment": DEPLOYMENT_ENVIRONMENT, "environment_url": url,
        "log_url": f"https://github.com/{repo}/actions/runs/{run_id}", "auto_inactive": False,
    })
    record = verification_record(repo, pull, deployment, url, release, status, run_id, attempt)
    proofs.append({"name": artifact_name(record), "record": record})
    return url


def requested_pulls(repo, event):
    if "issue" in event:
        yield from related(repo, event["issue"]["number"], from_issue=True)
        return

    if "client_payload" in event:
        payload = event["client_payload"]
        source = payload.get("git") or {}
        sha = source.get("sha")
        if (event.get("sender", {}).get("login") != "vercel[bot]"
                or (payload.get("project") or {}).get("id") != settings()["projectId"]
                or payload.get("environment") != "preview"
                or not isinstance(sha, str) or not re.fullmatch(r"[a-f0-9]{40}", sha)):
            return
        for pull in json.loads(github(f"repos/{repo}/commits/{sha}/pulls")):
            if pull["head"]["sha"] == sha:
                yield pull["number"]
        return

    run = event["workflow_run"]
    if (run["event"] != "pull_request" or run["conclusion"] != "success"
            or (run.get("head_repository") or {}).get("full_name") != repo):
        return
    owner = repo.split("/", 1)[0]
    pulls = github(
        f"repos/{repo}/pulls", "--method", "GET", "--paginate",
        "-f", "state=open", "-f", f"head={owner}:{run['head_branch']}",
        "--jq", ".[] | @json",
    )
    for line in pulls.splitlines():
        pull = json.loads(line)
        if pull["head"]["sha"] == run["head_sha"]:
            yield pull["number"]


def main():
    settings()
    event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())
    repo = event["repository"]["full_name"]
    numbers = dict.fromkeys(requested_pulls(repo, event))
    requested_sha = (event.get("workflow_run", {}).get("head_sha")
                     or (event.get("client_payload", {}).get("git") or {}).get("sha"))
    summary = []
    proofs = []
    failed = False
    for number in numbers:
        try:
            pull = json.loads(github(f"repos/{repo}/pulls/{number}"))
            if requested_sha and pull["head"]["sha"] != requested_sha:
                summary.append(f"PR #{number} · 이후 커밋으로 갱신됨")
                continue
            if eligible(repo, pull):
                callback = "client_payload" in event
                deployment_host, reused = preview(pull, reuse_only=callback)
                if deployment_host is None:
                    continue
                summary.append(f"PR #{number} · " + ("기존 프리뷰 재사용" if reused else "신규 프리뷰 요청"))
                url = publish_ready_preview(repo, pull, deployment_host, proofs)
                if url is None:
                    summary.append(f"PR #{number} · 프리뷰 빌드 대기")
                elif url:
                    print(f"PR #{number} · {url}", flush=True)
                    github("--method", "POST", f"repos/{repo}/statuses/{pull['head']['sha']}",
                           "-f", "context=Vercel Preview URL", "-f", "state=success",
                           "-f", "description=Preview ready", "-f", f"target_url={url}",
                           "--silent")
                    summary.append(f"PR #{number} · 현재 커밋의 프리뷰 준비 완료")
                else:
                    summary.append(f"PR #{number} · 현재 커밋의 프리뷰 게시 조건 변경")
            else:
                summary.append(f"PR #{number} · 대상 아님")
        except MissingVercelToken as error:
            summary.append(f"PR #{number} · `vercel-preview` 환경의 `VERCEL_TOKEN` 누락")
            print(f"PR #{number}: {error}", file=sys.stderr)
            failed = True
        except Exception as error:
            summary.append(f"PR #{number} · 처리 실패")
            print(f"PR #{number}: {error}", file=sys.stderr)
            failed = True
    if output := os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(output, "a", encoding="utf-8") as stream:
            print("\n\n".join(summary) or "대상 PR 없음", file=stream)
    if output := os.environ.get("GITHUB_OUTPUT"):
        with open(output, "a", encoding="utf-8") as stream:
            print("proofs=" + json.dumps(proofs, separators=(",", ":")), file=stream)
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())
