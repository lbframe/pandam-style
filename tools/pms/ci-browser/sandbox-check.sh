#!/usr/bin/env bash
# Prove that <chrome> runs with its sandbox on.
#
# The browser is launched without --no-sandbox. The check passes only when a
# renderer process runs in a user namespace other than the caller's (the
# namespace layer) with a seccomp-bpf filter installed (`Seccomp: 2`). A
# browser that cannot create its sandbox aborts at startup, and the check
# fails with its output.
#
# Usage: sandbox-check.sh <chrome>
set -euo pipefail

CHROME="${1:?usage: sandbox-check.sh <chrome>}"
"$CHROME" --version
PROFILE="$(mktemp -d)"
LOG="$(mktemp)"
BROWSER=
cleanup() {
  if [ -n "$BROWSER" ]; then
    kill "$BROWSER" 2> /dev/null || true
    wait "$BROWSER" 2> /dev/null || true
  fi
  # Child processes can outlive the browser for a moment and still write.
  for _ in 1 2 3 4 5 6; do
    rm -rf "$PROFILE" 2> /dev/null && break
    sleep 0.5
  done
  rm -f "$LOG"
}
trap cleanup EXIT

"$CHROME" --headless --disable-gpu --no-first-run \
  --user-data-dir="$PROFILE" --remote-debugging-port=0 about:blank \
  > "$LOG" 2>&1 &
BROWSER=$!

OWN_USERNS="$(readlink /proc/self/ns/user)"
for _ in $(seq 1 60); do
  kill -0 "$BROWSER" 2> /dev/null || break
  for proc in /proc/[0-9]*; do
    cmdline="$({ tr '\0' ' ' < "$proc/cmdline"; } 2> /dev/null)" || continue
    case "$cmdline" in
      *"--user-data-dir=$PROFILE"*) ;;
      *) continue ;;
    esac
    case "$cmdline" in
      *"--type=renderer"*) ;;
      *) continue ;;
    esac
    userns="$(readlink "$proc/ns/user" 2> /dev/null)" || continue
    seccomp="$(awk '$1 == "Seccomp:" { print $2 }' "$proc/status" 2> /dev/null)" || continue
    echo "renderer ${proc#/proc/}: user namespace $userns (caller $OWN_USERNS), Seccomp: $seccomp"
    if [ "$userns" != "$OWN_USERNS" ] && [ "$seccomp" = 2 ]; then
      echo "SANDBOX_OK: namespace and seccomp-bpf layers are active"
      exit 0
    fi
    echo "SANDBOX_MISSING: the renderer is not sandboxed" >&2
    exit 1
  done
  sleep 0.5
done

echo "SANDBOX_UNAVAILABLE: no renderer started; browser output:" >&2
cat "$LOG" >&2
exit 1
