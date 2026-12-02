# A failed lane run gives up the claims a queued task waits for

- **Date:** 2026-12-02
- **Amends:** `decisions/2026-11-26-a-commit-directly-lane-commits-on-its-own-branch-until-its-gate-passes.md`

## Decision

A failed lane run whose take-out could not move its files keeps its claims no longer than a queued task needs
them. On each tick, before the launches, `freeFailedLaneClaims` (`scheduler/scheduler.ts`) reads each queued run's
claim conflict; when the holder is a failed lane run with no take-out queued or running (`KeptWorkGate.isTakingOut`),
its claims are released in one write (`releaseFailedLaneClaims`, `runner/lane-take-out.ts`) and the queued task
launches on the same tick. The write acts only if the run is still failed and its task's newest run, so a Retry or a
new start since the read wins.

- The failed card gains a line, once: 10db gave up the areas because the named task waits for them, the files may
  still be in Your folder, the work is on the lane branch, and Retry takes the areas again and puts the work back.
  With no open card the line is a task notice.
- Nothing is released while no queued task needs the claim: the protection of the 2026-11-26 decision (no lane
  starts on a failed run's files) holds for every lane that does not share its areas, and for a take-out that is
  still queued or running.
- Retry needs no new code: the run is queued again and its launch takes its areas like any start. If another lane
  holds an area by then, it shows an ordinary claim wait.
- A queued run that waits for a claim a failed run holds, with its card open, says so by name: "for api, still held
  by <task>, which failed and waits for you on "<card>"". That wait can end, so the Stuck card no longer calls it
  something that can't happen by itself. A finished holder, or a failed one with no card, reads as before.

Built; not run against a real take-out that failed (the test seeds the failed run).

## Why

On 2026-12-02 in Ampsio a run ran out of moves and its out-of-moves card waited unanswered for hours. Its take-out
did not move its files, so the run kept its claims and seven queued lanes were stuck behind it, each raising a
Stuck card that said the holder "has finished". Releasing eagerly at failure would drop the 2026-11-26 protection for
lanes that never needed those areas, and a take-out that is still moving the files must finish first, so the release
waits for a queued task that needs a claim. The risk is the one `releaseReplacedLaneRun` already takes: a lane that
starts may meet the failed run's files, and the card says where they are.

Turned down: releasing in `settle` for every outcome (loses the protection), and answering the failed card on the
builder's behalf (the answer is theirs).
