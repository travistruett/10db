# A landing records its commit and whether its own check was green

- **Date:** 2026-12-05
- **Amends:** `2026-11-26-a-commit-directly-lane-commits-on-its-own-branch-until-its-gate-passes.md` (a lane's
  landing is now recorded, where it left nothing)

## Decision

- Every local landing writes one `landing` evidence row per finished run (`landing-record.ts`): the landed commit,
  the check's reading (`GateCheckDetail`), whether the landing matches that check, the approved commit, the run's
  newest own commit, and a verdict (`landingVerdict`, `UnverifiedWhy`).
- **Lane:** the landing is one new commit on the base's tip. It stands on the check's base when its first parent is
  the base tip the check stood on; a base that moved after the check reads `base_moved`. It carries the work the
  check judged when the check's `head` is the run's newest own commit that landed; a commit made after the check
  reads `changed_after_check`.
- **Copy:** the landing fast-forwards the candidate, so it carries the checked work when the batch's `ship_check`
  judged that commit; a record for another commit reads `changed_after_check`, and none reads `check_unknown`.
- A run whose newest Review or QA step rejected but still reached Done reads `review_rejected`. An approving
  review that names no commit, or work git could not read, reads `check_unknown`: "could not read" is never
  "no commits" or "no review".
- A run whose newest own commit is not the one its approving review judged reads `changed_after_approval`,
  recorded now and re-judged in M6.
- A later green commit never redeems an earlier one: each landing is judged on its own check.
- **Accepted residual:** a lane can read verified on the base plus its own paths although its check judged Your
  folder's whole tree, including other runs' uncommitted files (open question 1 of the M2b plan).

## Why

A landing credited as verified on a base or work its check never saw is a false success. The record keeps
the facts so credit follows them, and reads unknown inputs as unverified, not as verified.
