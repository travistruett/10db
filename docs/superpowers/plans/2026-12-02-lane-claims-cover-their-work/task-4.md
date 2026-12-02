# Task 4: the start side

Read the plan index's Brief and Global Constraints first. Decision: the paragraph "A run's next start".

## Files

- `apps/daemon/src/scheduler/scheduler.ts` (`claimAskOf`, the launch line's conflict read, `endlessWait`,
  `reportLongParks`, the launch write); `apps/daemon/src/daemon/services.ts` (start-time release removed);
  `apps/daemon/src/takeover/`.
- `apps/daemon/src/runner/runner.ts` (`run()`: the `queuedBehind` check moves before `putBackFirst`).
- `apps/daemon/src/delivery/kept-work-start.ts` (`putBackAtStart`), `apps/daemon/src/pass/put-back.ts`
  (`putBackKeptWork` gains an owned-path filter).

## Interfaces

Calls `getTaskKeptWork(db, id): TaskKeptWork | null` (its `claims`), `holdsOwner(rel, project, claims): boolean`,
`queuedBehind(db: DbReader, id: WorkstreamId): WorkstreamId | null`.

## Behaviour

- `claimAskOf`: requests = task areas (or pass areas) + `parkedClaims` + the task's kept work `claims`, deduplicated.
- Same-task take-over (index, "Same-task take-over"): the launch line's `claimConflict`, `endlessWait` and
  `reportLongParks` ignore a holder that is a Failed or Cancelled run of the asker's task and is not parking
  (`gate.isParking`). In the launch write, after its conflict check passed, release that run's claims, then
  `acquireClaims`; a refusal throws so the write rolls back. This works whether that run's park was `held` or never ran,
  and replaces the start-time `releaseReplacedLaneRun` in `daemon/services.ts`.
- Take-over by the builder (`apps/daemon/src/takeover/`): it waits on the gate while the task is parking, then puts the
  task's kept work back as a start does (`putBackAtStart`'s Your-folder path) before the builder's session.
- `run()`: if `queuedBehind(db, id)` is set before `putBackFirst`, requeue as today without putting back; the sweep
  then owes it `yield`, which releases (outcome `nothing` when the folder holds none of its work).
- Put-back at start in Your folder: only paths for which `holdsOwner(path, project, activeClaims(run))`; the others stay
  saved (narrowed as unmerged files are today) and the put-back notice names them and the area that owns each.

## Tests

- Extend `scheduler.test.ts` "gives up the claims of a failed lane run…": a new start of the failed run's own task
  launches while that run's park is `held`, holding its claims.
- Extend `delivery/kept-work-start.test.ts`: a kept work whose claims include one outside the task's areas is asked for
  at launch, and a path whose owning claim the run lacks stays saved and is named.
