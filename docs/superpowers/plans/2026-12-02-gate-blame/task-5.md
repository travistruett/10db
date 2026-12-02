# Task 5: copy and pass batches get the fix task

Read the index's Brief and Global Constraints first. Size: Core (landing). Depends on task 4. Folds in
tsk_01a21f6d-3177.

**Files:** `apps/daemon/src/delivery/ship.ts` (`decide`, `insertFixTask`, `refuseLocalCopyFix`),
`delivery/cards.ts`, `apps/daemon/src/pass/close.ts` (`failGate`, `startPageFixes`).

**Design:**

- A separate copy's batch loses its exclusion: its gate runs before its landing writes the folder, so reopening it
  loses nothing. Its fix task needs a review step, as a start into a copy does (`COPY_NEEDS_REVIEW`); without
  one the write rolls back and the gate's card is raised.
- Out of Moves' More and Change work on a failed copy, refused only while its landing may have written the folder.
- A Workbench pass's batch never reaches the ship gate: ship, `checkBatch` and recovery all pass it by, and its
  close gates the pass's tip through `gatePassTip`. Its fix starts there: when the close's gate fails on files of
  the pass's signed-off pages (`namedInLog`), each page it names takes the failing lines as its next message, in
  a new run (`reopenSignedOffPage`), in the write that reopens the pass, and the close's notice names them. The
  pages are the pass's tasks, so no other task joins the pass. Close Pass runs the gate again: a close ships the
  lists the builder confirmed, so it is not run again by itself. `decide` keeps the card as a guard for a pass
  batch, which a fix task in its batch could never ship.

**Tests:** `copy-fix-start.test.ts`: a copy whose landing gate fails on its own change reopens with a queued fix
task, no card, and nothing landed. `pass/close.test.ts`'s failed-gate test: the close's copy gate names Settings'
page, which reopens in a queued run whose next action is the message with the failing lines.
