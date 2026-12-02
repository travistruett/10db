# Task 2: park a lane run before it lets go of its claims

Read the plan index's Brief and Global Constraints first. Decision: "Park".

## Files

- `apps/daemon/src/runner/lane-take-out.ts` becomes `apps/daemon/src/runner/lane-park.ts` (`git mv`); its FAILED
  subscription becomes `parkLane(…, ParkReason.Failed)`. The startup scan stays.
- `apps/daemon/src/runner/runner.ts`: `parkedOnPrerequisite` (~3215), `parkedOnClaim` (~3243), `cancelNow` (~1639).
- `apps/daemon/src/scheduler/scheduler.ts`: `freeAwaitedClaims` (~496).
- `apps/daemon/src/inbox/failed-card.ts` wording only where it names "take-out".

## Interfaces

Implements `ParkReason`, `parkLane`, `holdsFolderWork` exactly as in the index. `ParkContext` is today's
`TakeOutContext`.

## Behaviour (state-table rows 1, 2, 5, 6, 10, 12, 13)

- `holdsFolderWork(row)` false: release as today, no git.
- True: the transition to Queued (or Cancelled) is written as today but the claims are not released in it; `parkLane`
  runs on the Cut queue under the folder's git hold, does what the take-out does (commit unfinished work on the lane,
  restore paths to base, `setTaskKeptWork`), and releases the claims in the write that records kept work. Kept work for
  a cancelled run is recorded too, and its task notice names the branch ("A new start puts this work back").
- The run cannot launch while a park of it is queued or running (extend the kept-work gate's `takingOut` hold to every
  reason).
- `freeAwaitedClaims`: a lane holder with folder work is parked first; the take happens in the scheduler tick after the
  park released the claims. A park that keeps the claims (`off_base`, `failed`) leaves the waiter waiting and raises the
  holder's card.
- Never parks a run with a live session or a lease (Global Constraints); such a call is a no-op that logs.

## Tests

- Regression on the real pipeline (`createTestEngine`), the AMP-144 shape: lane A commits a file and parks on a claim
  wait; lane B takes the area. Asserts A's file is out of the folder and on A's lane, A's kept work is recorded, B's
  step ends DONE without a send-back, and A's restart puts the file back. Value card: why_new=escaped bug (Ampsio
  6f94f95c and AMP-144, 2026-12-02).
- Cancel with folder work: one assertion added to the existing take-out test (kept work recorded, files back to base).
