# Task 5: copy batches get the fix task

Read the index's Brief and Global Constraints first. Size: Core (landing). Depends on task 4. Folds in
tsk_01a21f6d-3177.

**Files:** `apps/daemon/src/delivery/ship.ts` (`decide`, `insertFixTask`, `refuseLocalCopyFix`),
`delivery/cards.ts`.

**Design:**

- A separate copy's batch loses its exclusion: its gate runs before its landing writes the folder, so reopening it
  loses nothing. Its fix task needs a review step, as a start into a copy does (`COPY_NEEDS_REVIEW`); without
  one the write rolls back and the gate's card is raised.
- Out of Moves' More and Change work on a failed copy, refused only while its landing may have written the folder.
- A Workbench pass's batch keeps the card. It never reaches this gate in production (ship, `checkBatch` and
  recovery all pass it by, and its close gates through `gatePassTip`), and a fix task could not ship it. Starting
  a fix task from a pass close's failed gate is a follow-up.

**Tests:** `copy-fix-start.test.ts`: a copy whose landing gate fails on its own change reopens with a queued fix
task, no card, and nothing landed.
