# Task 2: a copy task that cannot be a copy runs in the folder

Spec: "1.2 Copy as the default, and moving tasks" (second bullet); the index's state table.

## Files

- `apps/daemon/src/delivery/start.ts`: `refuseLocalCopy` (about 287-304), `refuseStart` (about 1156-1163),
  `startLocalCopy`, `cutWaitingCopy`.
- `apps/daemon/src/daemon/services.ts`: `startTask` (about 852-872), which picks `inCopy` and otherwise calls
  `startTaskWithPlan(state, taskId)` (`apps/daemon/src/team/steps.ts:221`): that is the folder start path.
- `packages/db/src/store/tasks.ts` `placeTaskByRule`, `packages/db/src/store/batches.ts` `deleteCuttingBatch`:
  called, not changed.

## What it must do

- Add `copyUnfit(project, task): string | null` in `start.ts`: the reason a task cannot be a copy, or null. Reasons:
  its process has no review step; its areas name a `deps`-scoped hazard (a new check); it lands off the base; the
  project has no gate command; `localCopies` is off. `refuseLocalCopy` keeps throwing `copyUnfit`'s reason; only
  `refuseStart` stops refusing for it. `services.startTask` and `cutWaitingCopy` ask `copyUnfit` before they reach
  `refuseLocalCopy`. Every other refusal stays (a `planForStart` failure, a dirty folder, a live promote). The
  review-step check needs `planForStart(db, ...)`, so make `copyUnfit` a `BatchStarter` method or give it `db`.
- **At a start:** `services.startTask` asks `copyUnfit` before choosing `inCopy`. With a reason, it calls
  `placeTaskByRule` (shared, that reason) in a write and takes the existing `startTaskWithPlan` branch, so the
  answer's kind is the folder one and `BatchStarter.startTask` keeps returning a `BatchDto`.
- **At a queued copy's cut** (`cutWaitingCopy`): a queued copy's tasks hold QUEUED runs, so `placeTaskByRule` would
  refuse them. In one write, in this order: `deleteCuttingBatch` (it cancels the runs), `placeTaskByRule` for the
  unfit task, `insertPlannedWorkstream(w, taskId, plan, null)`, keeping `forgetStartSiblings` in that write as the catch has
  it today; then `ctx.onWorkQueued()`. No card.
- A queued copy with several tasks exists only as a dependency join. At its cut only the unfit members leave it: each is
  placed `shared` by rule with its own reason and gets a planned QUEUED folder run, which the scheduler holds while
  any dependency is unfinished (`queueWait.dependency` in `launchQueued`, `scheduler.ts`), so it starts after the
  copy's work has landed. A fit member that depends on a task that left cannot be cut without it: its run is
  cancelled and the start card naming the dependency is raised, so it returns to the Board. The other members are
  cut as one copy. When no member stays, the batch is deleted.
- **Stays a refusal:** `passMoves.startInCopy` (`apps/daemon/src/daemon/start.ts`, about 3229-3234: a pass holds the
  folder) and a fix-join into an existing copy (`start.ts`, about 562-563: the work is already in the copy).
- The reason shows where a rule placement's reason shows today.

## Tests (only these)

- One new case in `apps/daemon/src/delivery/copy-queue.test.ts`: a queued copy whose task turns unfit before its cut
  ends with the batch gone, the task placed `shared` with the reason, one QUEUED folder run and no Inbox item. Red
  first.
  `Value: protects=a queued copy that cannot be cut still runs its task; fails_when=the task is left with no run and no card; why_new=core (the copy start path); no_claim=the hand-off in services.startTask, which the loop e2e covers in task 4`.
