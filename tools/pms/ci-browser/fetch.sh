#!/usr/bin/env bash
# Fetch the CI browser archive, verify it and unpack it.
#
# The browser is Chrome for Testing at the version committed in
# ../ci-browser.json. The archive in <download-directory> is accepted only if
# its SHA-256 matches chrome-linux64.zip.sha256, whether it was just
# downloaded or restored from a cache. It is then unpacked to
# <target-directory>/chrome-linux64.
#
# Usage: fetch.sh <download-directory> <target-directory>
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DOWNLOADS="${1:?usage: fetch.sh <download-directory> <target-directory>}"
TARGET="${2:?usage: fetch.sh <download-directory> <target-directory>}"
VERSION="$(node -p 'require(process.argv[1]).version' "$HERE/../ci-browser.json")"
URL="https://storage.googleapis.com/chrome-for-testing-public/${VERSION}/linux64/chrome-linux64.zip"

mkdir -p "$DOWNLOADS" "$TARGET"
verify() (cd "$DOWNLOADS" && sha256sum --check --strict "$HERE/chrome-linux64.zip.sha256")
if [ ! -f "$DOWNLOADS/chrome-linux64.zip" ] || ! verify; then
  echo "downloading $URL"
  curl --fail --location --silent --show-error --retry 3 \
    --output "$DOWNLOADS/chrome-linux64.zip" "$URL"
  verify
fi
rm -rf "$TARGET/chrome-linux64"
unzip -q "$DOWNLOADS/chrome-linux64.zip" -d "$TARGET"
