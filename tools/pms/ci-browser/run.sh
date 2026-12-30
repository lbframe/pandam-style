#!/usr/bin/env bash
# Run a command where the CI browser is installed: in the pms-ci-browser
# container that build-image.sh built.
#
# The container is the runner's own environment with the browser and its
# libraries added. It runs as the calling user, with the same working
# directory, home, tool cache, network and environment, so a command behaves
# as it does on the runner and its outputs stay in the work tree.
#
# The browser keeps its sandbox. It is not root, and SYS_ADMIN is added to the
# container only so that Docker's seccomp filter allows the unprivileged
# user-namespace system calls the sandbox makes; the command itself holds no
# capability. Observed on the Ubuntu 24.04 runners: without the option the
# browser aborts with "No usable sandbox!". Unconfining the container's
# AppArmor profile as well makes it abort again, because Ubuntu's restriction
# on unprivileged user namespaces then applies to it.
#
# PMS_CI_IMAGE names another local image that has the browser too, such as the
# one of Dockerfile.engines.
#
# Usage: run.sh <command> [argument...]
set -euo pipefail

WORK="$(dirname "$RUNNER_TEMP")"
ENVIRONMENT=()
for name in $(compgen -e); do
  ENVIRONMENT+=(--env "$name")
done

exec docker run --rm --init \
  --cap-add SYS_ADMIN \
  --ipc host --network host \
  --user "$(id -u):$(id -g)" \
  --volume /etc/passwd:/etc/passwd:ro \
  --volume /etc/group:/etc/group:ro \
  --volume "$HOME:$HOME" \
  --volume "$RUNNER_TOOL_CACHE:$RUNNER_TOOL_CACHE" \
  --volume "$WORK:$WORK" \
  --workdir "$PWD" \
  "${ENVIRONMENT[@]}" \
  "${PMS_CI_IMAGE:-pms-ci-browser}" "$@"
