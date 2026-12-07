# A doubted call a lane said it needed still raises its card, and counts as blocking

- **Date:** 2026-12-06
- **Amends:** `decisions/2026-12-06-a-run-never-waits-on-the-builder-for-the-judges-doubt.md`

## Decision

- `report_blocked` weighs only the skips of the session that calls it (made at or after its start) that the
  builder hasn't approved. A skip from an earlier step, or one already approved with Run these now, neither holds
  the run nor counts as a doubt.
- When it refuses a session whose skips are all 10db's judge's doubts, it records the refusal on the run
  (`recordDoubtBlocked`, a `report_blocked` tool record; an accepted call holds the run and records none). The lane
  is told to finish the step without the calls and not to hand off for them (`DOUBT_ONLY_BLOCK`, and the lane brief's
  skipped rule).
- At the run's end the skipped card is raised for such a run even when its task is done
  (`wasDoubtBlocked`): the one Inbox item, listing the calls with Run these now. A done task's other skips stay in
  its drawer only, as before.
- Such a run counts as blocked for standing-approval candidates, as a held one does, so "Stop skipping …?" is
  offered at once for its kinds.
- Every test of "a skip that is only the judge's doubt" goes through `isJudgeDoubt`: `report_blocked`, Run and Make
  Routine (`makesRoutine`, which a `cant_run_in_lane` skip no longer passes), and the skip recorder's candidate
  refresh.

## Why

Review of the amended record found that the run it lets finish could finish Done with no Inbox item at all: a done
task's skips were left to its drawer, so the builder never learned that the lane needed a call it went without.
It also found that a skip from an earlier step, or one already approved, could still hold a run whose own session
only met doubts.
