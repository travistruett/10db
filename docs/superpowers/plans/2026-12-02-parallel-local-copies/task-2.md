# Task 2: Add a Fix Task joins only a failed copy

Read the index's Brief and Global constraints first. Spec section: "1.6 Add a Fix Task".

## Files

- `apps/daemon/src/delivery/start.ts` `isCopyFixStart` (about line 462) and the error a refused join gives.
- `apps/desktop/src/views/board/batch/add-fix-task.tsx` and where `batch-panel.tsx` offers it (about line 205).
- `apps/daemon/src/delivery/follow-up-start.ts`, `delivery/skip-follow-up.ts`, `daemon/start.ts` (about line 4078):
  read only. A follow-up's join and the builder's Add a Fix Task send the same `{ title, taskIds, batchId }`, and a
  Retry card replays a stored request, so they are told apart from data, never from an input field.

## What it must do

- For a local copy, a start with `batchId` is accepted:
  - while the batch is FAILED, for any open task (today's rule);
  - while the batch is OPEN, only for a task that depends on a member of the copy or is a pending follow-up of a
    member's run.
  Any other task is refused with: "A separate copy takes a fix task only after it fails; start this task on its
  own".
- The panel offers Add a Fix Task on a local copy only when it has failed; on an open copy whose run failed, Retry is
  the route, and the modal's text says so. Pull-request worktree batches are unchanged (open or failed).

## Tests (only these)

- `apps/daemon/src/delivery/copy-fix-start.test.ts`: extend its one case: an unrelated task is refused for an open local copy, and a follow-up of a member still joins.
