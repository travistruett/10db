# A prerequisite that ended puts what waits on it on one card

- **Date:** 2026-12-05
- **Amends:** `decisions/2026-11-28-a-run-blocked-on-a-prerequisite-waits-as-a-queued-run-behind-a-dependency.md`,
  `decisions/2026-12-03-closing-a-failed-task-can-release-its-dependents.md`

## Decision

A prerequisite that can't finish by itself (its latest run failed, or it was cancelled) has one card for
everything that waits on it, and the wait is no longer endless.

- **What waits is read from the store.** `endedPrerequisites` lists each ended prerequisite with the open
  tasks whose latest run is queued or paused. The stall sweep uses it instead of the scheduler's in-memory
  wait, so a restart, or a wait the scheduler shows as something else (a paused account), changes nothing.
- **A failed prerequisite uses its failure card.** Each waiting run is a line under "Holding up: N tasks". The
  card offers Retry Dependency (retries the failed run), Drop Dependency (`dropPrerequisite` deletes the edges
  to the open dependents, which launch on the next tick; one that needed the work fails and says so) and
  Cancel Waiting Tasks (cancels `waitingChain`, deepest first). Drop and Cancel close the card as answered; the
  failed task stays failed on the Board.
- **A cancelled prerequisite gets its own card** (`prerequisite-ended:<taskId>`, built in the same plan's
  task 3) with the same three answers; Retry Dependency there starts the prerequisite as the Board does.
- **A line goes when its task stops waiting** (`pruneCause`): cancelled, done another way, or released. The
  last line going takes the Holding-up block and the three answers off a failure card, and closes the
  `prerequisite-ended` card.

## Why

Dependents of a dead prerequisite waited for ever and could be freed only by a rescue by hand. The failure
card already named them, but offered no way out, kept a line after its task was done, and dropped a dependent
whose shown wait was its paused account. Drop keeps the earlier `--release-dependents` rule (the builder
chooses, nothing is destroyed) but removes only the edges to the dependents, not the prerequisite's own.
