# Task 5: a live session yields by handing off

Read the plan index's Brief and Global Constraints first. Decision: the paragraph on a live session.

## Files

- `apps/daemon/src/mcp/claim-wait.ts` (`breakDeadlock`), `apps/daemon/src/mcp/claim-deadlock.ts` (the builder's
  deadlock answer), `apps/daemon/src/runner/runner.ts` (the deadline stop).

## Interfaces

Calls `folderOwners(db, projectId, paths)`, `owedPark` (`yield` for a queued-behind run), and
`Runner.restartStalled(id, { note })`.

## Behaviour

- Before yielding, a lane yielder checks whether any changed path in the folder is owned by it under the claims it
  would give (`changedPaths` + `folderOwners`; git unreadable counts as yes). No → today's yield. Yes → nothing is
  released; the pair is recorded with `queue: true` whatever the move, and the yield answer tells the agent: commit
  what it has, call `write_handoff`, end its turn; 10db puts its work aside and starts it again after the other task.
- The run's next loop meets `queuedBehind` and requeues; the sweep parks it (`yield`) and the other run's poll
  acquires.
- Deadline: if the session has not ended `YIELD_HANDOFF_MS` (5 min) after the answer, the daemon calls
  `restartStalled(id, { note })` (a bare `stop(id, 'stalled')` writes no state). The note says the run was stopped to
  give way in a claim deadlock. Its restart attempt counts like a stall's, which is wanted: a session that ignores a
  hand-off twice is stuck. It requeues with claims kept, meets `queuedBehind`, and the sweep parks it.
- `task_start_dirt.handedBy` is no longer written for lane runs; old rows are read as before.

## Tests

- Extend the existing deadlock-yield test (`mcp/claim-deadlock.test.ts` or `runner/routed-wait.test.ts`, whichever drives
  `breakDeadlock`) with a lane yielder holding folder work: the answer asks for a hand-off, the contested claim stays
  held until the park, then moves. Value card: protects=a live session never loses a claim over its files;
  fails_when=the yield releases before the park; why_new=claims (core); no_claim=the 5-minute deadline.
