# A landing records its commit and whether its own check was green

- **Date:** 2026-12-05
- **Amends:** `2026-11-26-a-commit-directly-lane-commits-on-its-own-branch-until-its-gate-passes.md` (a lane's
  landing is now recorded, where it left nothing)

## Decision

- Every local landing writes one `landing` evidence row per finished run (`landing-record.ts`): the landed commit,
  the check's reading (`GateCheckDetail`), whether the landing matches that check, the approved commit, the run's
  newest own commit, and a verdict (`landingVerdict`, `UnverifiedWhy`).
- **Lane:** the landing is one new commit on the base's tip. It matches the check only when its first parent is the
  base tip the check stood on and the check's `head` is the run's newest own commit that landed. A base that moved
  after the check, or a commit made after it, reads unverified (`base_moved`); an unknown input reads
  `check_unknown`.
- **Copy:** the landing fast-forwards the candidate, so it matches when the batch's `ship_check` judged that
  commit; a record for another commit, or none, does not vouch for it.
- A run whose newest own commit is not the one its approving review judged reads `changed_after_approval`. This
  is recorded now and re-judged in M6.
- A later green commit never redeems an earlier one: each landing is judged on its own check.

## Why

A landing credited as verified on a base or work its check never saw is a false success. The record keeps
the facts so credit follows them, and reads unknown inputs as unverified, not as verified.
