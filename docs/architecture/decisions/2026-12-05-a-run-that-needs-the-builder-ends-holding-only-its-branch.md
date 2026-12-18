# A run that needs the builder ends holding only its branch

- **Date:** 2026-12-05
- **Amends:** the rule that a step that reported itself blocked failed its run as `blocked`
- **Amended by:** `decisions/2026-12-06-a-second-gate-runs-only-beside-a-light-one.md`, for a held copy freeing its slot

## Decision

- A lane run whose step calls `report_blocked` (a skipped call it can't do without, or a one-way-door or access
  question) ends its turn in HELD with next action `held` (`cause` `blocked` or `one_way_door`) and one card.
  `holdOnBranch` makes the write: state, next action, no session, no lease. The run is not failed and no attempt
  is charged.
  - **A one-way-door question** is its own card. One already answered when the turn ends sends the run straight
    back to QUEUED with the answer, and settles its assumption `delivered`.
  - **Any other block** raises the held card (`raiseHeldCard`, fold key `held:<run>`): why it stopped, the
    skipped calls (`skippedBody`, marked listed so the run-end card does not list them again), and the
    `HeldChoice` answers.
- **What HELD keeps and frees.** The worktree and branch stay. The lane is freed at once. Claims are released by
  `yieldClaimsWhileWaiting` only when the run has no commits on a lane branch or its batch's branch and nothing
  uncommitted sits under them, so a held run never hands uncommitted files to another run. A sibling that took
  the claims of a held run with commits on the shared batch branch could edit the same lines, and the run's
  leave-out or answer would then collide; keeping them costs throughput while the run waits.
- **A run on a lane branch owes a park** (`ParkReason.Held`) when a waiter needs Your folder: its files go to
  its lane branch and its claims are released, and its relaunch puts them back through the park's existing
  put-back. A run held for the builder's check (`builder_review`) is never parked, as before.
- **Restart.** HELD is kept and charged no attempt. A held card closed without an answer is raised again; a
  withdrawn one-way-door card is replaced by a held card naming the question. Claims are yielded again, since the
  restart may have found the tree clean.
- **M4** frees a held run's stack (its copy slot and processes); until then a held run keeps them.

## Why

A blocked run was FAILED and counted against the task's rescues, though nothing in it was wrong and only the
builder could go on. Failing it also took its work out of Your folder. Holding only its branch keeps the work
and its place, frees the lane, and leaves one card that says what is needed.

## Cost

A held run's copy slot and stack stay until M4. The answers on the card (run the skipped calls, send back,
cancel) are a later change of the same series; until it lands only Cancel from the Board moves the run.
