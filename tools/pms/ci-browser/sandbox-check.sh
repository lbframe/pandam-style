#!/usr/bin/env bash
# Prove that the browser runs with its sandbox on.
#
# A renderer counts as sandboxed only when both hold, against the browser
# process that started it:
#   - it runs in another user namespace (the namespace layer);
#   - it runs under more seccomp filters (`Seccomp_filters` in
#     /proc/<pid>/status, Linux 5.9 and later) and in filter mode
#     (`Seccomp: 2`).
# A container filters every process in it, and a child inherits that filter,
# so `Seccomp: 2` alone shows nothing. The renderer must have installed the
# browser's own filter on top of what it inherited.
#
# Usage:
#   sandbox-check.sh <chrome>
#     Launch the browser and require a sandboxed renderer. Then run the
#     negative control: launch it with its seccomp filter turned off, so the
#     renderer keeps the namespace layer and the inherited filter only, and
#     require this check to reject that renderer.
#   sandbox-check.sh --audit <command> [argument...]
#     Run the command and judge every renderer that appears meanwhile, from
#     any browser. Exits with the command's status if it failed. Otherwise
#     fails if a renderer ran unsandboxed, or if no sandboxed renderer was
#     seen: an audit that saw nothing proves nothing.
#
# A renderer is forked inside the namespace, so one seen outside it is
# rejected at once. It installs its filter a moment after it starts, so one
# seen without it is judged again for GRACE_SECONDS before it is rejected. The
# audit counts a renderer that ends within that time, never seen with its
# filter, as ended before a verdict: it is not reported as sandboxed.
set -euo pipefail

GRACE_SECONDS=10

# --- /proc readers. Builtins only: the audit scans every process. ---

# Sets FIELD to a field of /proc/<pid>/status.
status_field() {
  local key value
  FIELD=
  while read -r key value; do
    if [ "$key" = "$2:" ]; then
      FIELD="$value"
      return 0
    fi
  done 2> /dev/null < "/proc/$1/status"
  return 1
}

# Sets CMDLINE to the command line of <pid>, arguments joined by spaces.
command_line() {
  local arguments=()
  CMDLINE=
  mapfile -d '' -t arguments 2> /dev/null < "/proc/$1/cmdline" || return 1
  CMDLINE="${arguments[*]}"
}

# Sets BROWSER_PID to the browser process of a child process: its nearest
# ancestor that is not itself a browser child (zygote, renderer, utility).
browser_of() {
  local pid="$1"
  BROWSER_PID=
  for _ in 1 2 3 4 5 6; do
    status_field "$pid" PPid || return 1
    pid="$FIELD"
    [ "$pid" -ge 1 ] || return 1
    command_line "$pid" || return 1
    case "$CMDLINE" in
      *" --type="*) ;;
      *)
        BROWSER_PID="$pid"
        return 0
        ;;
    esac
  done
  return 1
}

# Reads what judge compares, for renderer <pid> and its browser process.
# Returns 1 if something cannot be read, 2 if <pid> is no browser's renderer:
# a renderer runs the executable of its browser.
read_state() {
  browser_of "$1" || return 1
  [ -e "/proc/$1/exe" ] && [ -e "/proc/$BROWSER_PID/exe" ] || return 1
  [ "/proc/$1/exe" -ef "/proc/$BROWSER_PID/exe" ] || return 2
  NAMESPACE="$(readlink "/proc/$1/ns/user" 2> /dev/null)" || return 1
  BROWSER_NAMESPACE="$(readlink "/proc/$BROWSER_PID/ns/user" 2> /dev/null)" || return 1
  status_field "$1" Seccomp || return 1
  MODE="$FIELD"
  status_field "$1" Seccomp_filters || return 1
  FILTERS="$FIELD"
  status_field "$BROWSER_PID" Seccomp_filters || return 1
  BROWSER_FILTERS="$FIELD"
}

# Judges renderer <pid>. Sets EVIDENCE to one line of what was read, and
# VERDICT to:
#   sandboxed    both layers are active;
#   unsandboxed  the namespace layer is missing;
#   starting     the seccomp-bpf layer is missing, or the state of the live
#                process cannot be read: unsandboxed once the grace is over;
#   exited       the process ended meanwhile;
#   foreign      the process is not a renderer of a browser.
judge() {
  local state=0
  NAMESPACE_LAYER=unknown
  FILTER_LAYER=unknown
  EVIDENCE="renderer $1: its state could not be read"
  read_state "$1" || state=$?
  if [ "$state" != 0 ]; then
    VERDICT=starting
    [ "$state" != 2 ] || VERDICT=foreign
    [ -d "/proc/$1" ] || VERDICT=exited
    return 0
  fi
  EVIDENCE="renderer $1 (browser $BROWSER_PID): user namespace $NAMESPACE (browser $BROWSER_NAMESPACE), Seccomp: $MODE, Seccomp_filters: $FILTERS (browser $BROWSER_FILTERS)"
  NAMESPACE_LAYER=missing
  FILTER_LAYER=missing
  [ "$NAMESPACE" = "$BROWSER_NAMESPACE" ] || NAMESPACE_LAYER=active
  if [ "$MODE" = 2 ] && [ "$FILTERS" -gt "$BROWSER_FILTERS" ]; then
    FILTER_LAYER=active
  fi
  if [ "$NAMESPACE_LAYER" = missing ]; then
    VERDICT=unsandboxed
  elif [ "$FILTER_LAYER" = missing ]; then
    VERDICT=starting
  else
    VERDICT=sandboxed
  fi
}

# The filter count is the evidence; without it nothing here can be shown.
if ! status_field self Seccomp_filters; then
  echo "SANDBOX_UNVERIFIABLE: /proc/self/status has no Seccomp_filters (Linux 5.9 or later is required; this is $(uname -r))" >&2
  exit 1
fi
echo "kernel $(uname -r); this process runs under $FIELD seccomp filter(s)"

# --- sandbox-check.sh --audit <command> [argument...] ---

if [ "${1:-}" = --audit ]; then
  shift
  [ "$#" -ge 1 ] || {
    echo "usage: sandbox-check.sh --audit <command> [argument...]" >&2
    exit 2
  }
  RESULTS="$(mktemp)"
  trap 'rm -f "$RESULTS"' EXIT

  # One verdict per renderer, keyed by process id and start time.
  watch() {
    local stopping= proc pid key stat fields seen
    local -A settled=() first_seen=()
    trap 'stopping=1' TERM
    while :; do
      for proc in /proc/[0-9]*; do
        pid="${proc#/proc/}"
        command_line "$pid" || continue
        case "$CMDLINE" in
          *" --type=renderer"*) ;;
          *) continue ;;
        esac
        read -r stat 2> /dev/null < "$proc/stat" || continue
        # Field 22, the start time, counted after the parenthesised name.
        read -r -a fields <<< "${stat##*) }"
        key="$pid:${fields[19]:-}"
        [ -z "${settled[$key]:-}" ] || continue
        seen="${first_seen[$key]:-$SECONDS}"
        first_seen[$key]="$seen"
        judge "$pid"
        if [ "$VERDICT" = starting ]; then
          [ $((SECONDS - seen)) -ge "$GRACE_SECONDS" ] || continue
          VERDICT=unsandboxed
        fi
        echo "$VERDICT $EVIDENCE"
        settled[$key]=1
      done
      for key in "${!first_seen[@]}"; do
        [ -z "${settled[$key]:-}" ] || continue
        [ -d "/proc/${key%%:*}" ] && [ -z "$stopping" ] && continue
        # Gone, or still starting when the command ended.
        echo "exited renderer ${key%%:*}"
        settled[$key]=1
      done
      [ -z "$stopping" ] || break
      sleep 0.5
    done
  }
  watch >> "$RESULTS" &
  WATCHER=$!

  COMMAND_STATUS=0
  "$@" || COMMAND_STATUS=$?
  kill -TERM "$WATCHER" 2> /dev/null || true
  wait "$WATCHER" || true

  SANDBOXED=0
  UNSANDBOXED=0
  EXITED=0
  while read -r verdict evidence; do
    case "$verdict" in
      sandboxed)
        SANDBOXED=$((SANDBOXED + 1))
        echo "sandbox audit: $evidence"
        ;;
      unsandboxed)
        UNSANDBOXED=$((UNSANDBOXED + 1))
        echo "SANDBOX_MISSING: $evidence" >&2
        ;;
      exited) EXITED=$((EXITED + 1)) ;;
    esac
  done < "$RESULTS"
  echo "sandbox audit: $SANDBOXED renderer(s) sandboxed, $UNSANDBOXED not sandboxed, $EXITED ended before a verdict"
  [ "$COMMAND_STATUS" = 0 ] || exit "$COMMAND_STATUS"
  if [ "$UNSANDBOXED" != 0 ]; then
    echo "SANDBOX_MISSING: $UNSANDBOXED renderer(s) ran without the sandbox" >&2
    exit 1
  fi
  if [ "$SANDBOXED" = 0 ]; then
    echo "SANDBOX_AUDIT_EMPTY: no sandboxed renderer was seen" >&2
    exit 1
  fi
  echo "SANDBOX_AUDIT_OK: every renderer judged ran sandboxed"
  exit 0
fi

# --- sandbox-check.sh <chrome> ---

CHROME="${1:?usage: sandbox-check.sh <chrome> | sandbox-check.sh --audit <command> [argument...]}"
"$CHROME" --version
PROFILE=
LOG="$(mktemp)"
BROWSER=

stop_browser() {
  if [ -n "$BROWSER" ]; then
    kill "$BROWSER" 2> /dev/null || true
    wait "$BROWSER" 2> /dev/null || true
    BROWSER=
  fi
  [ -n "$PROFILE" ] || return 0
  # Child processes can outlive the browser for a moment and still write.
  for _ in 1 2 3 4 5 6; do
    rm -rf "$PROFILE" 2> /dev/null && break
    sleep 0.5
  done
  PROFILE=
}
trap 'stop_browser; rm -f "$LOG"' EXIT

# Launches the browser with the given extra switches and judges its
# renderers until one has a final verdict: `starting` becomes `unsandboxed`
# after GRACE_SECONDS. Returns 1 if no renderer started.
launch_and_judge() {
  local proc pid deadline=
  PROFILE="$(mktemp -d)"
  "$CHROME" --headless --disable-gpu --no-first-run "$@" \
    --user-data-dir="$PROFILE" --remote-debugging-port=0 about:blank \
    > "$LOG" 2>&1 &
  BROWSER=$!
  for _ in $(seq 1 120); do
    kill -0 "$BROWSER" 2> /dev/null || break
    for proc in /proc/[0-9]*; do
      pid="${proc#/proc/}"
      command_line "$pid" || continue
      case "$CMDLINE" in
        *" --type=renderer"*) ;;
        *) continue ;;
      esac
      # browser_of leaves the browser's own command line in CMDLINE.
      browser_of "$pid" || continue
      case "$CMDLINE" in
        *"--user-data-dir=$PROFILE"*) ;;
        *) continue ;;
      esac
      judge "$pid"
      case "$VERDICT" in
        exited | foreign) continue ;;
        starting)
          : "${deadline:=$((SECONDS + GRACE_SECONDS))}"
          [ "$SECONDS" -ge "$deadline" ] || continue
          VERDICT=unsandboxed
          ;;
      esac
      echo "$EVIDENCE"
      return 0
    done
    sleep 0.5
  done
  return 1
}

if ! launch_and_judge; then
  echo "SANDBOX_UNAVAILABLE: no renderer started; browser output:" >&2
  cat "$LOG" >&2
  exit 1
fi
if [ "$VERDICT" != sandboxed ]; then
  echo "SANDBOX_MISSING: the renderer is not sandboxed (namespace layer $NAMESPACE_LAYER, seccomp-bpf layer $FILTER_LAYER)" >&2
  exit 1
fi
echo "SANDBOX_OK: namespace and seccomp-bpf layers are active"
stop_browser

# Negative control. The one sandbox switch in this repository: it is what
# shows that the check above tells the browser's filter from the inherited
# one. This browser loads about:blank only and is stopped right after.
if ! launch_and_judge --disable-seccomp-filter-sandbox; then
  echo "CONTROL_UNAVAILABLE: no renderer started in the negative control; browser output:" >&2
  cat "$LOG" >&2
  exit 1
fi
if [ "$VERDICT" != unsandboxed ] || [ "$NAMESPACE_LAYER" != active ] || [ "$FILTER_LAYER" != missing ]; then
  echo "CONTROL_FAILED: a renderer launched without the browser's seccomp filter must be rejected, and for that filter alone (verdict $VERDICT, namespace layer $NAMESPACE_LAYER, seccomp-bpf layer $FILTER_LAYER)" >&2
  exit 1
fi
echo "CONTROL_OK: the check rejects a renderer that has the namespace layer and only the inherited seccomp filter(s)"
