#!/usr/bin/env bash
# Runs every repository check and ends with one summary line, which gives each step's seconds in the order
# the steps ran. Each step's output goes to .gate/<step>.log; the test and e2e steps also print theirs as
# they run.
# GATE_STEPS="lint test" limits the run (used by tests and for quick reruns). GATE_SKIP_RUST=1
# reports rust as skipped even when cargo is installed (a Linux machine with no Tauri system libraries).
# GATE_TEST_ARGS="--shard=1/4" adds arguments to the test step, split on spaces (CI's test shards).
# GATE_E2E_ARGS="--shard=1/2" does the same for the e2e step. CI's e2e jobs pick their spec files with
# E2E_FILE_GROUP instead (apps/desktop/e2e/file-groups.ts).
# Inside a sandbox (TENDB_SANDBOX=1, as a gate 10db runs has it; any other value runs it) e2e is
# reported as skipped. Each failing step gets a line naming the command that reruns it and its log
# ("FAILED lint: pnpm lint (log .gate/lint.log)"), which 10db's fix brief reads; with CI set, each
# failing step's last 150 log lines come before those lines. The summary line is always last.
# The gate is a heavy run: scripts/heavy-slot.sh runs it at low priority and one at a time on the Mac.
# It takes no slot in CI or a sandbox, and sets HEAVY_SLOT_HELD so this re-run does not ask again.
if [[ -z "${HEAVY_SLOT_HELD:-}" ]]; then
  exec bash "$(dirname "$0")/heavy-slot.sh" bash "$0" "$@"
fi
set -uo pipefail
cd "$(dirname "$0")/.."
# Logs from an earlier run would otherwise sit beside this run's, and a skipped step leaves none.
rm -rf .gate
mkdir -p .gate
# The cached `vp run` tasks key on this (scripts/tree-key.mjs); one that cannot be made never matches.
TENDB_TREE_KEY=$(node scripts/tree-key.mjs 2> /dev/null || date +%s-$$)
export TENDB_TREE_KEY

ALL_STEPS=(format lint typecheck test build e2e drift knip rust)
read -r -a steps <<< "${GATE_STEPS:-${ALL_STEPS[*]}}"
read -r -a test_args <<< "${GATE_TEST_ARGS:-}"
read -r -a e2e_args <<< "${GATE_E2E_ARGS:-}"
start=$SECONDS
# One entry per step, passed or failed: "lint 31s" or "rust skipped".
steps_run=()
failed=()
# One "FAILED <step>: <command> (log <path>)" line per failing step.
failed_lines=()

run_step() {
  local name=$1 began=$SECONDS command
  shift
  # The rerun command drops -s, which only quiets pnpm and make.
  command=" $* "
  command=${command// -s / }
  command=${command# }
  local status=0
  if [[ $live == 1 ]]; then
    # pipefail gives the step's own status, not tee's.
    "$@" 2>&1 | tee ".gate/$name.log" || status=$?
  else
    "$@" > ".gate/$name.log" 2>&1 || status=$?
  fi
  if [[ $status != 0 ]]; then
    failed+=("$name")
    failed_lines+=("FAILED $name: ${command% } (log .gate/$name.log)")
  fi
  steps_run+=("$name $((SECONDS - began))s")
}

# The test and e2e steps print their output as they run, as well as to their log, so a step that
# hangs until a timeout kills the gate still shows the test it was running.
live=0
run_step_live() {
  live=1
  run_step "$@"
  live=0
}

# cargo reads the crates.io index and downloads crates from two hosts. Inside a sandbox whose network
# allowlist lacks them, cargo only says "CONNECT tunnel failed, response 403", so a failed rust step
# whose log says that is told which hosts the allowlist needs.
rust_network_hint() {
  [[ " ${failed[*]-} " == *" rust "* ]] || return 0
  grep -q 'CONNECT tunnel failed' .gate/rust.log || return 0
  local hint="rust: cargo could not reach crates.io through the sandbox's proxy. Allow index.crates.io and static.crates.io in the sandbox's network allowlist, then rerun."
  printf '%s\n' "$hint" >> .gate/rust.log
  printf '%s\n' "$hint"
}

for step in "${steps[@]}"; do
  case "$step" in
    format) run_step format pnpm -s format:check ;;
    lint) run_step lint pnpm -s lint ;;
    typecheck) run_step typecheck pnpm -s typecheck ;;
    # bash 3.2 treats expanding an empty array as unbound under set -u.
    test) run_step_live test pnpm -s test ${test_args[@]+"${test_args[@]}"} ;;
    build) run_step build pnpm -s build ;;
    e2e)
      # WebKit runs its page, network and GPU processes as XPC services that launchd starts outside
      # the caller's sandbox, so a sandboxed gate (TENDB_SANDBOX=1) never starts it; CI runs it.
      if [[ "${TENDB_SANDBOX:-}" == 1 ]]; then
        steps_run+=("e2e skipped (sandboxed)")
      else
        run_step_live e2e pnpm -s --filter @10db/desktop e2e ${e2e_args[@]+"${e2e_args[@]}"}
      fi
      ;;
    drift) run_step drift pnpm -s drift ;;
    knip) run_step knip pnpm -s exec vp run knip ;;
    rust)
      if [[ -z "${GATE_SKIP_RUST:-}" ]] && command -v cargo > /dev/null 2>&1; then
        run_step rust make -s rust-check
        rust_network_hint
      else
        steps_run+=("rust skipped")
      fi
      ;;
    fail-probe) run_step fail-probe false ;;
    *) failed+=("unknown-step:$step") ;;
  esac
done

elapsed=$((SECONDS - start))
# CI keeps no .gate/ directory, so a failing step's log is printed there, before the summary line.
if [[ -n "${CI:-}" ]]; then
  for name in ${failed[@]+"${failed[@]}"}; do
    [[ -f ".gate/$name.log" ]] || continue
    echo "::group::$name log (last 150 lines)"
    tail -n 150 ".gate/$name.log"
    echo "::endgroup::"
  done
fi
for line in ${failed_lines[@]+"${failed_lines[@]}"}; do
  echo "$line"
done
breakdown=
# bash 3.2 treats expanding an empty array as unbound under set -u.
if ((${#steps_run[@]})); then
  breakdown=$(printf '%s · ' "${steps_run[@]}")
  breakdown=${breakdown% · }
fi
if ((${#failed[@]} == 0)); then
  echo "GATE PASS $breakdown (${elapsed}s)"
else
  echo "GATE FAIL: ${failed[*]} — logs in .gate/${breakdown:+; $breakdown} (${elapsed}s)"
  exit 1
fi
