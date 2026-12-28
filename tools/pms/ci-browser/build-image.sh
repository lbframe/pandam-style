#!/usr/bin/env bash
# Build the CI browser image from the verified archive, then prove the browser
# runs sandboxed in a container started the way run.sh starts it.
#
# Usage: build-image.sh <download-directory>
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DIR="${1:?usage: build-image.sh <download-directory>}"

CONTEXT="$(mktemp -d)"
trap 'rm -rf "$CONTEXT"' EXIT
"$HERE/fetch.sh" "$DIR" "$CONTEXT"
docker buildx build --builder default --load \
  --tag pms-ci-browser --file "$HERE/Dockerfile" "$CONTEXT"

"$HERE/run.sh" "$HERE/sandbox-check.sh" /opt/pms-ci-browser/chrome-linux64/chrome
