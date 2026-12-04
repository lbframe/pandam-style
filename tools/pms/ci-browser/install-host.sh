#!/usr/bin/env bash
# Install the CI browser on the runner itself. Needs passwordless sudo.
#
# The verified archive is unpacked to /opt/pms-ci-browser, the packages its
# deb.deps file lists are installed, and the AppArmor profile beside this
# script is loaded so that the browser keeps its sandbox.
#
# Usage: install-host.sh <download-directory>
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DIR="${1:?usage: install-host.sh <download-directory>}"
ROOT=/opt/pms-ci-browser

sudo install -d -o "$(id -u)" -g "$(id -g)" "$ROOT"
"$HERE/fetch.sh" "$DIR" "$ROOT"

mapfile -t DEPS < "$ROOT/chrome-linux64/deb.deps"
sudo apt-get update -qq
sudo env DEBIAN_FRONTEND=noninteractive \
  apt-get satisfy -y -qq --no-install-recommends "${DEPS[@]}"

if [ -d /sys/kernel/security/apparmor ]; then
  sudo install -m 0644 "$HERE/apparmor-profile" /etc/apparmor.d/pms-ci-browser
  sudo apparmor_parser --replace /etc/apparmor.d/pms-ci-browser
fi

"$HERE/sandbox-check.sh" "$ROOT/chrome-linux64/chrome"
