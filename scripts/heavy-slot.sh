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

low_priority() {
  if [[ "$(uname -s)" == Darwin ]]; then
    nice -n 10 taskpolicy -c utility "$@"
  else
    "$@"
  fi
}

# Where the slot cannot be made (a sandbox that cannot write ~/.10db/run), the command runs without it.
if ! mkdir -p "$(dirname "$lock")" 2> /dev/null || [[ ! -w "$(dirname "$lock")" ]]; then
  echo "heavy-slot: $(dirname "$lock") is not writable; running without the slot" >&2
  export HEAVY_SLOT_HELD=1
  low_priority "$@"
  exit $?
fi

# The holder file's fields: pid, start time (epoch seconds), the process's own start (ps lstart), command.
holder() { cat "$lock/holder" 2> /dev/null || true; }

# The process start time as ps prints it, or nothing for a dead pid.
lstart_of() { ps -o lstart= -p "$1" 2> /dev/null | sed 's/^ *//'; }

# Whether the lock's holder is gone: its pid is dead or now another process, or it never wrote its file and
# the lock is over 10 seconds old.
holder_is_dead() {
  local info pid recorded now age
  info=$(holder)
  if [[ -z "$info" ]]; then
    now=$(date +%s)
    age=$(stat -c %Y "$lock" 2> /dev/null || stat -f %m "$lock" 2> /dev/null || echo "$now")
    ((now - age > 10))
    return
  fi
  pid=${info%% *}
  kill -0 "$pid" 2> /dev/null || return 0
  recorded=$(sed -n '2p' "$lock/holder.lstart" 2> /dev/null)
  [[ -n "$recorded" && "$(lstart_of "$pid")" != "$recorded" ]]
}

announced=0
deadline=$((SECONDS + wait_seconds))
until mkdir "$lock" 2> /dev/null; do
  if holder_is_dead; then
    # One waiter at a time takes a dead lock over: the mutex is a directory, and the dead check is made
    # again under it, so a lock another waiter just made is never removed.
    if mkdir "$lock.takeover" 2> /dev/null; then
      if holder_is_dead; then rm -rf "$lock"; fi
      rmdir "$lock.takeover" 2> /dev/null
    elif [[ -n $(find "$lock.takeover" -maxdepth 0 -mmin +1 2> /dev/null) ]]; then
      rmdir "$lock.takeover" 2> /dev/null
    fi
    continue
  fi
  if [[ $announced == 0 ]]; then
    info=$(holder)
    if [[ -z "$info" ]]; then
      echo "heavy-slot: waiting for the Mac's one heavy run; its holder is starting" >&2
    else
      pid=${info%% *}
      rest=${info#* }
      started=${rest%% *}
      command=${rest#* }
      echo "heavy-slot: waiting for the Mac's one heavy run; held by pid $pid since $(date -r "$started" '+%H:%M:%S' 2> /dev/null || echo 'an unknown time'): $command" >&2
    fi
    announced=1
  fi
  if ((SECONDS >= deadline)); then
    echo "heavy-slot: gave up after ${wait_seconds}s; remove $lock if its holder is gone" >&2
    exit 1
  fi
  sleep 2
done

printf '%s %s %s\n' "$$" "$(date +%s)" "$*" > "$lock/holder"
{ echo "$$"; lstart_of "$$"; } > "$lock/holder.lstart"
child=''
release() {
  if [[ -f "$lock/holder" && $(cut -d' ' -f1 "$lock/holder") == "$$" ]]; then
    rm -rf "$lock"
  fi
}
trap 'release' EXIT
# The pids of a process and everything it started, deepest first.
tree_of() {
  local each
  for each in $(pgrep -P "$1" 2> /dev/null); do tree_of "$each"; done
  echo "$1"
}
# A signal goes on to the command and everything it started. A background job ignores SIGINT, so Ctrl-C
# goes on as TERM. Job control would put the run in its own process group, but then a command that reads
# the terminal stops.
forward() {
  # shellcheck disable=SC2046
  [[ -n "$child" ]] && kill -"$1" $(tree_of "$child") 2> /dev/null
}
trap 'forward TERM' TERM
interrupted=0
trap 'interrupted=1; forward TERM' INT
trap 'forward HUP' HUP

export HEAVY_SLOT_HELD=1
# Started without the function, so $! is the command itself and the slot is held until it has exited.
if [[ "$(uname -s)" == Darwin ]]; then
  nice -n 10 taskpolicy -c utility "$@" &
else
  "$@" &
fi
child=$!
wait "$child"
status=$?
# A signal interrupts the first wait; the command may still be exiting.
while kill -0 "$child" 2> /dev/null; do
  wait "$child"
  status=$?
done
# The command was sent TERM for a Ctrl-C, and the caller is told of the Ctrl-C.
((interrupted && status == 143)) && status=130
exit "$status"
