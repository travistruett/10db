# Task 2: Add a Fix Task joins only a failed copy

Read the index's Brief and Global constraints first. Spec section: "1.6 Add a Fix Task".

## Files

- `apps/daemon/src/delivery/start.ts` `isCopyFixStart` (about line 462) and the error a refused join gives.
- `apps/desktop/src/views/board/batch/add-fix-task.tsx` and where `batch-panel.tsx` offers it (about line 205).
- `apps/daemon/src/delivery/follow-up-start.ts`: read only. A follow-up of a copy's task still joins its open copy;
  that path must keep working, so the rule applies to the builder's Add a Fix Task, not to `starts.join` for
  follow-ups. Find how the two are told apart at `startBatchApart`, and if they are not, add the narrowest
  distinction (an input field the follow-up path sets).

## What it must do

- For a local copy, a start with `batchId` from Add a Fix Task is accepted only while the batch is FAILED. For an
  OPEN local copy it is refused with: "A separate copy takes a fix task only after it fails; start this task on its
  own".
- The panel offers Add a Fix Task on a local copy only when it has failed. Pull-request worktree batches are
  unchanged (open or failed).

## Tests (only these)

- `apps/daemon/src/delivery/copy-fix-start.test.ts`: extend its one case with the refusal for an open local copy.
