# 10db times the landing's own check at landing; a measurement not met withholds credit and opens one card

- **Date:** 2026-12-05
- **Amends:** commit `2802a0f23` (#1379, measurement criteria are met only by the lane's recorded numbers)

## Decision

A criterion that bounds the duration of the landing's full check (the project's gate for a local landing, the
required checks for a pull request), or of one named phase of it, is **owned by 10db** (`ownedMeasureOf`, a
closed table in `measured-proof.ts`). A bare "check", "fast check", "precheck", any other quantity and anything the
table cannot parse stay the lane's to measure.

- **Before landing** an owned criterion reads `unread` ("10db measures this at landing"). It never sends a run
  back; the run is not verified until the landing read.
- **At landing** the sweep writes one `acceptance` row (`detail.atLanding`, once per landed commit): the run's last
  read, `reviewFollows` included, with each owned criterion replaced by `ownedMeasureMet` against the landing record.
- **Met** within the bound, **not met** over it. **Unread** with a setup-health note when the landing has no check
  record, the gate prints no phase summary, the phase is absent or skipped, or the landing is a pull request (its
  checks are not timed yet). Unread withholds credit and raises no card: it is setup, not a decision.
- **Not met**, or any unproven lane-measured criterion, withholds credit and opens one Out of moves card per run
  and round (fold key `unproven:<run>:<round>`) with the numbers. No fix task is filed for a measurement; More and
  Change still file one on the builder's answer, Drop takes the criterion off.
- `landingCredited` is true when a landing exists, is verified, and the run reads verified.

## Why

The lane cannot honestly time the check of the commit that lands: the check runs after the lane ends, on the base
that lands. #1379 left such a criterion to whatever the build report claimed, so it could be met by words alone or
unmet forever. 10db holds the numbers, so 10db reads them. Anchoring the table to the check's own words keeps a
criterion about something the lane can time ("the fast check") on the lane-measured path. A fix task for a slow
gate would only ask a session to guess, so the builder decides.
