# Task 4: the start side

Read the plan index's Brief and Global Constraints first. Decision: the paragraph "A run's next start".

## Files

- `apps/daemon/src/scheduler/scheduler.ts` (`claimAskOf`; the launch write).
- `apps/daemon/src/runner/runner.ts` (`run()`: the `queuedBehind` check moves before `putBackFirst`).
- `apps/daemon/src/delivery/kept-work-start.ts` (`putBackAtStart`), `apps/daemon/src/pass/put-back.ts`
  (`putBackKeptWork` gains an owned-path filter).

## Interfaces

Calls `getTaskKeptWork(db, id): TaskKeptWork | null` (its `claims`), `holdsOwner(rel, project, claims): boolean`,
`queuedBehind(db: DbReader, id: WorkstreamId): WorkstreamId | null`.

## Behaviour

- `claimAskOf`: requests = task areas (or pass areas) + `parkedClaims` + the task's kept work `claims`, deduplicated.
- Launch write: before `acquireClaims`, release the active claims of the task's other runs that are Failed or
  Cancelled (the task's own work passes to its new run). The gate (task 3) already holds the launch while one of them
  parks.
- `run()`: if `queuedBehind(db, id)` is set before `putBackFirst`, requeue as today without putting back; the sweep
  then owes it `yield`, which releases (outcome `nothing` when the folder holds none of its work).
- Put-back at start in Your folder: only paths for which `holdsOwner(path, project, activeClaims(run))`; the others stay
  saved (narrowed as unmerged files are today) and the put-back notice names them and the area that owns each.

## Tests

- Extend `delivery/kept-work-start.test.ts`: a kept work whose claims include one outside the task's areas is asked for
  at launch, and a path whose owning claim the run lacks stays saved and is named.
