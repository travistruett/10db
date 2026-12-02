# Task 4: a live session never loses a claim over its work

Read the plan index's Brief and Global Constraints first. Decision: the paragraph on a live session that must give up
a claim.

## Files

- `apps/daemon/src/claims/claim-wait.ts` (~549, ~619), `claim-deadlock.ts` (~147): the later asker's yield.
- `apps/daemon/src/mcp/tools.ts` (~578): `release_claim`.
- `apps/daemon/src/runner/runner.ts` (~7396): the migrations hazard give-back.

## Behaviour (state-table rows 7, 8, 9)

- Deadlock yield by a lane run whose folder holds work under the contested claims: the yield answer tells the agent to
  commit, call `write_handoff` and end its turn; when its session ends the run goes Queued behind the other (as the
  2026-11-27 deadlock rule queues it) and is parked (`ParkReason.Yield`). The contested claim is released by the park,
  not by the yield call. Without folder work under those claims, the yield is unchanged.
- `release_claim` of a claim covering the run's uncommitted or lane-committed paths in the folder is refused with the
  paths and "commit them, or hand off and end your turn".
- Migrations hazard: kept while the folder holds a migration file the run wrote or committed; released at landing or
  by a park.
- The handed-paths record (`task_start_dirt.handedBy`) is no longer written for lane runs; existing rows are read as
  before.

## Tests

- Extend the existing deadlock-yield test (`routed-wait.test.ts` or the claim-deadlock test) with a lane run that holds
  folder work: asserts the yield asks for a handoff and that the claim moves only after the park. Value card:
  why_new=claims (core).
