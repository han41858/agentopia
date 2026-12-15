#!/bin/sh
set -eu

cmp package.json /opt/agentopia/package.json
cmp package-lock.json /opt/agentopia/package-lock.json
# Keep executables in the image because the runner mounts /tmp with noexec.
cp -Rs /opt/agentopia/node_modules .
