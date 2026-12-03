# Task 1: the cap and the queue

Read the index's Brief, Global constraints and Interfaces first. Spec section: "1.1 The cap and the queue".

## Files

- `packages/db/src/store/local-copies.ts` and the package entry point; `packages/db/AGENTS.md`'s note.
- `apps/daemon/src/delivery/start.ts`: `startLocalCopy`, `advanceCopyQueue`, `prepareShared` (the live-promoting
  check near line 658), the doc comments that say one copy.
- `apps/daemon/src/delivery/copy-queue.ts`: what wakes the queue.
- `apps/daemon/src/scheduler/scheduler.ts` `copyWait` and `scheduler/queue-waits.ts` (the wait line).
- `packages/contracts/src/local-copy.ts` (the `Queued` step's doc), `apps/daemon/src/delivery/AGENTS.md`.
- `apps/desktop/src/views/settings/project-general-form.tsx`: drop "One copy runs at a time." from the help.
- A new decision, `docs/architecture/decisions/2026-12-02-a-commit-directly-project-runs-copies-up-to-its-task-cap.md`,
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
- The queue also advances when a project's `maxLanes` is raised (the project-updated event, or call it from the
  project patch service) and when an admission hold clears (task 3 calls `advanceCopyQueue` through a callback the
  daemon wires; add the callback's parameter here with a no-op default).
- While `admission.held()` is true, `advanceCopyQueue` and `startLocalCopy` cut nothing: a new copy waits `queued`.
  Take `held: () => boolean` as an injected dependency with a production default wired in `daemon/start.ts`.
- `prepareShared` refuses a folder start while **any** copy at work or landing is live-promoting.
- The wait line reads "for one of N copies to finish its work, then its turn as the next copy".
- Dependents joining a waiting copy, cancelled waiting copies, recovery skipping queued rows: unchanged.

## Tests (only these)

- `apps/daemon/src/delivery/copy-queue.test.ts`: change "cuts the oldest waiting copy first, and only one at a time"
  into the cap: with `maxLanes` 2, two copies are cut and the third waits; when one starts landing or fails, the
  third is cut; raising `maxLanes` cuts a waiting copy. Keep the other four cases passing. Prove the changed case red
  first. Value card `why_new=worktrees and the copy queue (core)`.
