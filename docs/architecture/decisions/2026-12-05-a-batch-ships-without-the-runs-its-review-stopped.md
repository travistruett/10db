# A batch ships without the runs its review stopped

- **Date:** 2026-12-05
- **Amended by:** `decisions/2026-12-21-10db-finishes-a-stopped-run-itself.md`, for when a stopped run leaves its batch, and for the second review being gone
- **Amends:** "Shipping work that failed review" in `what-reaches-the-builder` (the second review and Ship Anyway)

## Decision

- A run a reviewer rejected at its limit, whose second review rejected it again, leaves its batch on its own. Once
  every other member has settled and one is Done, the ship queue runs `leaveOut` for those runs: one revert commit
  of their commits, the left-out notice on each, the batch to SHIPPING, then the ship as any other.
- The run's failed card stays open with Later only. It says the batch shipped without the run; Retry is refused
  for a run of a shipped batch, so the task is started again from its drawer into a new batch.
- A revert that conflicts, or meets markers or uncommitted changes, raises today's left-out card and the batch
  waits on the builder. Neither the start-up sweep nor a later event retries it.
- At start, after recovery, each open batch gets its due second reviews and a ship check, so a crash after the last
  sibling settled leaves nothing waiting.
- A run with no batch is unchanged: one card, its lane branch kept.

## Why

After a blocker at the limit stops the run, its batch would wait on Ship anyway for approved siblings and the
batches queued behind them. A task that stops to wait on the builder is a bug.
