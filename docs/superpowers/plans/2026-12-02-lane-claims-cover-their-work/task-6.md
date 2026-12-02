# Task 6: measure on Ampsio, then the docs

Read the plan index's Brief and Global Constraints first.

## Before (on the build before this ships) and after (a day on this build)

- Park and put-back seconds (p50, p95) from the daemon log (`lane park finished` with `durationMs`, added by task 2).
- Claim waits per hour and their average length (Factory's waits).
- Ampsio gate durations and timeouts (gate.finished events).
- Count of send-backs whose paths another run owns (should be 0) and of "files no task holds" notices.

Write the numbers into the PR body of the last task and into `~/Agents/notes/10db/` for the builder.

## Docs

- `apps/daemon/src/runner/AGENTS.md`, `scheduler/AGENTS.md`, `delivery/AGENTS.md`: the hold and park rules, in place of
  the sentences they replace (word budgets).
- Mark the decision Built.
