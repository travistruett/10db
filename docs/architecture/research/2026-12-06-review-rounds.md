# Review rounds per task

## Brief

- **Question:** should the review limit, or what a first review round lists, change?
- **State:** the report is built; it is not yet measured on real data, so there is no answer and nothing
  has changed. It needs the 10db database, which no lane can read.
- **Today's limit:** each rigor's `reviewRounds`: Light 1, Standard 1, Careful 2, Critical 2
  ([the decision](../decisions/2026-11-13-each-rigor-sets-its-review-rounds-and-fix.md)).
- **Today's instructions:** round 1 already lists every finding, and later rounds check the earlier ones
  ([the decision](../decisions/2026-10-30-later-review-rounds-check-only-earlier-findings.md)). The report
  tests whether that works.

## How to rerun

From a session outside a lane (it reads the database read-only; use a new worksheet path each time):

```sh
pnpm --filter @10db/daemon measure:review-rounds --write --worksheet "$TMPDIR/review-rounds-worksheet.md"
```

`--limit` (50), `--project <id>` and `--db <path>` narrow or move it. The tables below are counts only,
since the database spans every project; titles and finding text are only in the worksheet, which stays out
of the repository.

## What is counted

- A round is one more than the rejections the task's role had already given, over all the task's runs.
- A task's rigor is what it would run at today; its era is that of its first verdict.
- A later blocker is a repeat, caused by the fix, or a new security or data-loss problem when the reviewer
  marked it so. Free-text rejections carry no marks and count as unclassified: read them in the worksheet
  and add the tallies under [Read by hand](#read-by-hand).
- A second review (10db's own re-review of rejected work once its batch settles) is counted and marked. One
  the builder has since retried is no longer recorded, so it counts as an ordinary round.
- Left out: acceptance send-backs, and review runs that gave no verdict.

## How the numbers decide

Fixed before measuring:

- Raise a rigor's `reviewRounds` (at most 3) only if tasks ending on a rejection often converge with one
  more round, their later blockers being mostly repeats or breakage from the fix.
- Change the round-1 wording only if a large share of later-round blockers were problems already there in
  round 1.
- Otherwise change nothing; smaller tasks come first.

## Counts

<!-- review-rounds:begin -->

Not yet measured.

<!-- review-rounds:end -->

## Read by hand

Not yet read. One row per role: unclassified blockers that were new, repeats, or caused by the fix, and how
many of the new ones were already there in round 1.
