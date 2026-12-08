#!/usr/bin/env bash
# Runs a command as one of the Mac's heavy runs: at low priority, and one at a time across every
# checkout and session, so two hand-run gates never compete with each other or with the builder's apps.
#
# Usage: bash scripts/heavy-slot.sh [--priority-only] <command> [args…]
# --priority-only gives low priority and no slot, for a run that must never wait (the pre-push precheck).
#
# The slot is the directory ~/.10db/run/heavy.lock (TENDB_HEAVY_LOCK_DIR overrides it), made with `mkdir`
# so only one caller gets it; the file `holder` inside holds the holder's pid, start time and command. A
# lock whose pid is dead is taken over. A caller that finds the slot taken prints one line naming the
# holder and polls until it is free, or until TENDB_HEAVY_WAIT_SECONDS (default 3600) passes, which fails.
#
# macOS runs the command under `nice -n 10 taskpolicy -c utility`, so the builder's UI wins every contention.
# Inside a lane sandbox (TENDB_SANDBOX=1, whose gate slots the daemon keeps) and in CI the command runs as
# is, with no slot. A command that runs inside a slot holds (HEAVY_SLOT_HELD=1) takes no second one.
set -uo pipefail

priority_only=0
if [[ "${1:-}" == --priority-only ]]; then
  priority_only=1
  shift
fi

if [[ $# -eq 0 ]]; then
  echo "usage: heavy-slot.sh <command> [args…]" >&2
  exit 2
fi

if [[ -n "${HEAVY_SLOT_HELD:-}" || "${TENDB_SANDBOX:-}" == 1 || -n "${CI:-}" ]]; then
  export HEAVY_SLOT_HELD=1
  exec "$@"
fi

if [[ $priority_only == 1 ]]; then
  export HEAVY_SLOT_HELD=1
  if [[ "$(uname -s)" == Darwin ]]; then exec nice -n 10 taskpolicy -c utility "$@"; fi
  exec "$@"
fi

lock="${TENDB_HEAVY_LOCK_DIR:-$HOME/.10db/run/heavy.lock}"
wait_seconds="${TENDB_HEAVY_WAIT_SECONDS:-3600}"
mkdir -p "$(dirname "$lock")"

# Prints "pid started command" of the holder, or nothing when the holder file is not written yet.
holder() { cat "$lock/holder" 2> /dev/null || true; }

# Whether the lock's holder is gone: its pid is dead, or it never wrote its file and the lock is old.
holder_is_dead() {
  local info pid
  info=$(holder)
  if [[ -z "$info" ]]; then
    # mkdir and the holder file are two steps; a lock with no file for 10 seconds was left by a crash.
    [[ -n $(find "$lock" -maxdepth 0 -mmin +0.17 2> /dev/null) ]]
    return
  fi
  pid=${info%% *}
  ! kill -0 "$pid" 2> /dev/null
}

announced=0
deadline=$((SECONDS + wait_seconds))
until mkdir "$lock" 2> /dev/null; do
  if holder_is_dead; then
    # Renaming is atomic, so of several callers taking over one dead lock only one moves it.
    stale="$lock.stale.$$"
    if mv "$lock" "$stale" 2> /dev/null; then
      rm -rf "$stale"
    fi
    continue
  fi
  if [[ $announced == 0 ]]; then
    info=$(holder)
    pid=${info%% *}
    rest=${info#* }
    started=${rest%% *}
    command=${rest#* }
    echo "heavy-slot: waiting for the Mac's one heavy run; held by pid ${pid:-?} since $(date -r "${started:-0}" '+%H:%M:%S' 2> /dev/null || echo '?'): ${command:-?}" >&2
    announced=1
  fi
  if ((SECONDS >= deadline)); then
    echo "heavy-slot: gave up after ${wait_seconds}s; remove $lock if its holder is gone" >&2
    exit 1
  fi
  sleep 2
done

printf '%s %s %s\n' "$$" "$(date +%s)" "$*" > "$lock/holder"
child=''
release() {
  if [[ -f "$lock/holder" && $(cut -d' ' -f1 "$lock/holder") == "$$" ]]; then
    rm -rf "$lock"
  fi
}
trap 'release' EXIT
trap '[[ -n "$child" ]] && kill -TERM "$child" 2> /dev/null' TERM INT HUP

export HEAVY_SLOT_HELD=1
if [[ "$(uname -s)" == Darwin ]]; then
  nice -n 10 taskpolicy -c utility "$@" &
else
  "$@" &
fi
child=$!
wait "$child"
status=$?
# A signal interrupts the first wait; the child may still be exiting.
if kill -0 "$child" 2> /dev/null; then
  wait "$child"
  status=$?
fi
exit "$status"
