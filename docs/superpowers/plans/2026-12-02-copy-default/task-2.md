# Task 2: a copy task that cannot be a copy runs in the folder

Spec: "1.2 Copy as the default, and moving tasks" (second bullet); the index's state table, fifth row.

## Files

- `apps/daemon/src/delivery/start.ts`: `refuseLocalCopy`, `startLocalCopy`, `cutWaitingCopy`, `advanceCopyQueue`.
- `packages/db/src/store/tasks.ts`: `placeTaskByRule` (called, not changed).
- The Inbox card `cutWaitingCopy` raises for a refused queued copy: removed with its builder.

## What it must do

- Where `refuseLocalCopy` throws for a reason about the task or the project's set-up (no review step, a
  `deps`-scoped hazard, lands off the base, no gate, copies off), the task is placed in Your Folder with that
  reason (`placeTaskByRule`) and handed to the folder start path. The starter itself refuses folder starts for a
  local project, so hand it the way a folder task is started today (the scheduler's queue), not by calling the
  folder branch of the starter.
- A batch of several tasks where one cannot be a copy: that task goes to the folder; the rest start as the copy.
- `cutWaitingCopy` does the same for a queued copy, then deletes the empty batch; no card.
- A refusal that is not about copy fitness (a dirty folder, a live promote) stays a refusal.
- The reason shows where a rule placement's reason shows today (the task's placement line).

## Tests (only these)

- Extend `apps/daemon/src/delivery/copy-queue.test.ts`'s refused-copy case: the task ends placed `shared` with the
  reason and queued for the folder; no Inbox item. Red first.
  `Value: protects=a copy start that cannot be a copy still runs; fails_when=the task is refused or left with no run; why_new=core (the copy start path, recovery of a queued copy); no_claim=the folder run's outcome`.
