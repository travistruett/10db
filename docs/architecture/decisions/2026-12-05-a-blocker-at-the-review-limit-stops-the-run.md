# A blocker at the review limit stops the run

- **Date:** 2026-12-05
- **Amended by:** `decisions/2026-12-21-10db-finishes-a-stopped-run-itself.md`, for what happens before the failed card
- **Supersedes:** `decisions/2026-10-31-ship-at-the-review-retry-limit.md`
- **Amends:** `decisions/2026-11-13-each-rigor-sets-its-review-rounds-and-fix.md` (what happens at a rigor's
  review rounds)

## Decision

- A Review or QA rejection at the rigor's round limit (`atRoundLimit`) fails the run as `rejected_at_limit` with
  the one failed card (`flagFailed`, `ReviewCardDetail` carrying the blocking findings), whatever the task's kinds.
  A run that committed nothing still fails as `nothing_built`. The batch's second review runs once it settles.
- Nothing ships at the limit and nothing is filed: the "Resolve the open findings" follow-up, its appended
  findings and the repeat-findings card are no longer written. Rows and cards already stored stay readable and
  answerable (`shippedAtLimit`, `findings-repeat`), and the writers their answers use stay.
- A loop run gets the failed card like any run; its retry-limit follow-up, which held the findings, is gone.

## Why

Thirteen runs in seven days reached DONE with a review that still rejected the work, and each left a follow-up
task nobody read. A reject now carries a blocker (`decisions/2026-12-05-a-review-finding-is-blocking-or-not-and-later-blockers-name-their-cause.md`),
so a rejection that survives the last round is a real stop, not a note.
