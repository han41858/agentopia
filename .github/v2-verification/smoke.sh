#!/usr/bin/env bash
set -euo pipefail

image=${1:?검사용 이미지 이름이 필요합니다}
repo=$(git rev-parse --show-toplevel)
candidate=$(mktemp -d)
trap 'rm -rf "$candidate"' EXIT
git -C "$repo" archive HEAD | tar -x -C "$candidate"

run_stage() {
  local mount_mode=$1
  local command=$2
  shift 2
  docker run --rm --pull=never --network none --read-only --cap-drop=ALL \
    --security-opt=no-new-privileges --pids-limit 384 --cpus 2 --memory 3g \
    --user "$(id -u):$(id -g)" --tmpfs /tmp:rw,nosuid,nodev,size=1g \
    -e HOME=/tmp -e CI=true \
    --mount "type=bind,source=$candidate,target=/candidate${mount_mode}" \
    --workdir /candidate --entrypoint /bin/sh "$image" \
    -ec "$command" ai-validation "$@"
}

# v2 runs the formatter in a writable staging copy with candidate paths as arguments.
run_stage '' '
  cmp package-lock.json /opt/agentopia/package-lock.json
  /opt/agentopia/node_modules/.bin/prettier --write -- "$@"
' src/main.tsx
git -C "$repo" show HEAD:src/main.tsx | cmp - "$candidate/src/main.tsx"

# Each check starts with a fresh temporary project, as in the v2 runner.
for check in 'npm test' 'npm run build' 'npm run test:ui -- --workers=2'; do
  run_stage ',readonly' '
    cmp package.json /opt/agentopia/package.json
    cmp package-lock.json /opt/agentopia/package-lock.json
    cp -R . /tmp/project
    cd /tmp/project
    # Keep executables in the image because the runner mounts /tmp with noexec.
    cp -Rs /opt/agentopia/node_modules .
    /bin/sh -ec "$1"
  ' "$check"
done
