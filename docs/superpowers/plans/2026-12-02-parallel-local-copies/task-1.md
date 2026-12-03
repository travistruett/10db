# Task 1: the cap and the queue

Read the index's Brief, Global constraints and Interfaces first. Spec section: "1.1 The cap and the queue".

## Files

- `packages/db/src/store/local-copies.ts` and the package entry point; `packages/db/AGENTS.md`'s note.
- `apps/daemon/src/delivery/start.ts`: `startLocalCopy`, `advanceCopyQueue`, `prepareShared` (the live-promoting
  check near line 658), the doc comments that say one copy.
- `apps/daemon/src/delivery/copy-queue.ts`: what wakes the queue (add `EventType.ProjectChanged` to its filter).
- `apps/daemon/src/scheduler/scheduler.ts`: the tick's wake of the queue (below).
- `apps/daemon/src/scheduler/scheduler.ts` `copyWait` and `scheduler/queue-waits.ts` (the wait line).
- `packages/contracts/src/local-copy.ts` (the `Queued` step's doc), `apps/daemon/src/delivery/AGENTS.md`.
- `apps/desktop/src/views/settings/project-general-form.tsx`: drop "One copy runs at a time." from the help.
- A new decision file in the decisions folder, named `2026-12-02-a-commit-directly-project-runs-copies-up-to-its-task-cap`,
  superseding the one-at-a-time part of `2026-11-24-a-commit-directly-project-may-use-separate-copies.md` and
  amending `2026-11-25-a-copy-task-waits-for-the-copy-in-progress.md`.

## Signatures

```ts
export function copiesAtWorkOf(db: DbReader, projectId: ProjectId): BatchDto[];
// start.ts today: const queued = waiting.length > 0 || copyInProgressOf(db, project.id) !== null;
// start.ts today: while (copyInProgressOf(db, projectId) === null) { ... cutWaitingCopy ... }
```

## What it must do

- A copy start is cut at once while `copiesAtWorkOf(project).length < project.maxLanes` and nothing waits ahead;
  otherwise it waits with step `queued`. `advanceCopyQueue` cuts the oldest waiting copies while there is room.
- SHIPPING and FAILED copies are not counted. A Retry of a failed copy reopens it past the cap; the next cut waits.
- `advanceCopyQueue`'s loop breaks after one cut today; it runs until the cap is reached or nothing waits.
- The queue also advances when a project's `maxLanes` is raised: `EventType.ProjectChanged`
  (`packages/db/src/store/projects.ts`, about line 486) joins `copy-queue.ts`'s filter.
- While `admission.held()` is true, `advanceCopyQueue` and `startLocalCopy` cut nothing: a new copy waits `queued`.
  This is the only thing that holds a cut (a cut does not go through the scheduler). Take `held: () => boolean` as
  an injected dependency; this track owns its wiring in `daemon/start.ts`.
- **One wake for every hold.** Load, disk, drain and memory holds clear without a batch or run event, and the disk
  hold has no clear callback. So the scheduler's tick calls `advanceCopyQueue` whenever it finds admission not held
  and `queuedCopyBatchIds(db)` is not empty. No hold needs a callback of its own.
- `prepareShared` refuses a folder start while **any** unfinished copy of the project is live-promoting (read
  `unfinishedCopyOf`'s set, not `copiesAtWorkOf`: a promoting copy is SHIPPING).
- An OPEN copy whose run failed or waits on a person still holds its place under the cap; the wait line counts it.
- The wait line reads "for one of N copies to finish its work, then its turn as the next copy".
- Dependents joining a waiting copy, cancelled waiting copies, recovery skipping queued rows: unchanged.

## Tests (only these)

- `apps/daemon/src/delivery/copy-queue.test.ts`: change "cuts the oldest waiting copy first, and only one at a time"
  into the cap: with `maxLanes` 2, two copies are cut and the third waits; when one starts landing or fails, the
  third is cut; raising `maxLanes` cuts a waiting copy; a held admission cuts nothing and the next tick after it
  clears does. Keep the other four cases passing. Prove the changed case red
  first. Value card `why_new=worktrees and the copy queue (core)`.
