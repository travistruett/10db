# A run that built nothing never ends Done

- **Date:** 2026-11-30
- **Amends:** `2026-10-31-ship-at-the-review-retry-limit.md`

## Decision

A rejection that uses up the review rounds ships the work and files its findings only when the run
committed something (`shipsAtRetryLimit` takes the run's own commit count). A run with no commits that a
review or QA step rejected at the limit ends Failed as `nothing_built`, with the blocker the reviewer named
as its reason. Its card reads "Nothing was built: <blocker>" and offers Change the Task, recommended when a
blocker is named, and Drop It. A run with no commits that review approved still ends Done. A count git
could not give counts as built, so the earlier rule holds.

The cards that follow a shipped run say what they found. An acceptance card gives, for each criterion it
could not prove, what was found, and names the follow-up task when the review findings are already filed,
offering only what is still the builder's. A "findings repeat" card is titled by the task the findings
started from and the round, and recommends leaving it. One sweep closes a "couldn't confirm" or "findings
repeat" card when a standing task already carries its criteria (the follow-up the run's own step recorded,
or another task with the same criterion text).

## Why

An empty diff passes a typecheck and lint gate, so a run that read a file it could not see ended Done
"shipped with its findings filed", and the builder met a chain of cards about work nobody did. 22 of 348
Done runs in a week had no commits, 11 of them raised 16 cards. Approved empty runs are real (11 of the 22),
so only the rejected ones fail. A text match between task descriptions would close cards on resemblance, so
the sweep uses a recorded link or an exact criterion.
