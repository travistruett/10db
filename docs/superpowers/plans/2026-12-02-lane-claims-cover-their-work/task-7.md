# Task 7: measure on Ampsio, then the docs

Read the plan index's Brief and Global Constraints first.

## Before (the build before this ships) and after (a day on this build)

- Park and put-back seconds (p50, p95), from `lane park finished` and the put-back log.
- Claim waits per hour and their average length; judge denials naming an earlier owning area.
- Ampsio gate durations and timeouts (`gate.finished`).
- Send-backs whose paths another run owns (expect 0); held parks per day; "files no task holds" notices.

Numbers go in the last PR's body and `~/Agents/notes/10db/`.

## Docs

- `apps/daemon/src/runner/AGENTS.md`, `scheduler/AGENTS.md`, `delivery/AGENTS.md`, `guard/AGENTS.md`: the partition,
  Hold and owed parks, replacing the sentences they contradict (runner's "A waiting or failed lane keeps its claims").
- Mark the decision Built.
