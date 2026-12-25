# 10db times the gate at landing, where it can; a measurement not met withholds credit and opens one card

- **Date:** 2026-12-05
- **Amends:** commit `2802a0f23` (#1379, measurement criteria are met only by the lane's recorded numbers)
- **Amended by:** `decisions/2026-12-24-the-inbox-holds-only-what-is-the-builders-to-decide.md`, the card for a measurement still open at landing

## Decision

A criterion is **owned by 10db** (`ownedMeasureOf`) only where 10db can time it: the project delivers locally with a
gate, a landing has recorded the gate's check (`ownedScopeOf`), and the criterion's words bound the duration of

- the gate itself as the subject ("the gate", "make gate", "the full check", "the full suite", "the CI run"), or
- a phase named as `<name> phase|step|job` or `<name> in the gate`, where the name is a phase in the project's last
  check record.

The bound follows the subject directly: "finishes in under 15 minutes", "takes no more than 1.5 hours", "runs in 20
minutes or less" (milliseconds to hours). Every other criterion, whatever it says about a step, a job or a build
("the login step completes in under 3 seconds"), and every criterion on a project that delivers by pull request,
stays the lane's to measure exactly as before.

- **Before landing** an owned criterion reads `unread` ("10db measures this at landing"). It never sends a run back;
  the run is not verified until the landing read.
- **At landing** the sweep writes one `acceptance` row (`detail.atLanding`, once per landed commit): the run's last
  read, `reviewFollows` and `sentBack` copied as they were, with each unread-by-ownership criterion replaced by
  `ownedMeasureMet` against the landing record.
- **Met** within the bound, **not met** over it. **Unread** with a setup-health note when the landing has no check
  record, the gate prints no phase summary, or the phase is absent or skipped. Unread withholds credit and raises no
  card: it is setup, not a decision.
- **A measurement still open at landing** (an owned one not met, or a lane-measured one unproven) opens one Out of
  moves card per run and landed commit, listing every open check, and files no fix task: one live thing per run. More
  and Change on the card file one fix task; Drop takes the criteria off.
- `landingCredited` is true when a landing exists, is verified, and the run reads verified.

## Why

The lane cannot honestly time the check of the commit that lands: the check runs after the lane ends, on the base
that lands. #1379 left such a criterion to whatever the build report claimed. 10db holds the numbers where it runs
the gate, so it reads them there. Owning only what 10db can time keeps a product criterion that mentions a step or
job from being judged by the gate's clock, and keeps pull-request projects unchanged until a landing there records
a duration.

A pull request landing records no check duration yet, so a pull-request project cannot have a measurement owned.
That gap is the follow-up task `tsk_01a24986-4858-75d2-ad57-5bf6a6e59428` (time a pull request landing by its
required checks); until it lands, those projects keep the lane-measured path and are told nothing they lack beyond
this record.
