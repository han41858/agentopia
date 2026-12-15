#!/usr/bin/env bash
set -euo pipefail

image=${1:?검사용 이미지 이름이 필요합니다}
repo=$(git rev-parse --show-toplevel)
stages="$repo/.github/ai-validation/stages.json"
candidate=$(mktemp -d)
trap 'rm -rf "$candidate"' EXIT
git -C "$repo" archive HEAD | tar -x -C "$candidate"

run_stage() {
  local mount_mode=$1
  local command=$2
  local timeout_seconds=$3
  shift 3
  timeout "$timeout_seconds" docker run --rm --pull=never --network none --read-only --cap-drop=ALL \
    --security-opt=no-new-privileges --pids-limit 384 --cpus 2 --memory 3g \
    --user "$(id -u):$(id -g)" --tmpfs /tmp:rw,nosuid,nodev,size=1g \
    -e HOME=/tmp -e CI=true \
    --mount "type=bind,source=$candidate,target=/candidate${mount_mode}" \
    --workdir /candidate --entrypoint /bin/sh "$image" \
    -ec "$command" ai-validation "$@"
}

# The formatter receives candidate paths in the writable staging copy.
run_stage '' "$(jq -er '.format.command' "$stages")" \
  "$(jq -er '.format.timeoutSeconds' "$stages")" src/main.tsx
git -C "$repo" show HEAD:src/main.tsx | cmp - "$candidate/src/main.tsx"

# Like v2, run each check in a fresh writable copy of the read-only candidate.
checks=$(jq -ce '.checks[]' "$stages")
while IFS= read -r stage; do
  command=$(jq -er '.command' <<<"$stage")
  timeout_seconds=$(jq -er '.timeoutSeconds' <<<"$stage")
  run_stage ',readonly' "cp -R . /tmp/project && cd /tmp/project
$command" "$timeout_seconds"
done <<<"$checks"
