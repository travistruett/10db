# A run never waits on the builder for 10db's judge's doubt

- **Date:** 2026-12-06
- **Amends:** `decisions/2026-12-05-a-run-that-needs-the-builder-ends-holding-only-its-branch.md`

## Decision

- `report_blocked` holds a run only for a skip at a limit, or one a judge refused outright (auto mode's denial, the
  guard's, the broker's, a refused host, a program the lane can't run). A skip that is only 10db's judge's doubt
  (`isJudgeDoubt`: its own classifier, `tendb_judge`, with no limit named: an unclear reading, a second opinion
  that couldn't settle it or didn't answer, a call too long to read) is not a reason: a run whose only skips are
  doubts is refused with `DOUBT_ONLY_BLOCK`, finishes the change without the call, and ends its turn as usual.
  The run-end skipped card lists the doubted calls with Run these now, the one Inbox item.
- An unassumed one-way-door or access question still holds the run, whatever its skips.
- The same on every provider: a Claude lane on 10db's judge and a Codex lane record doubts the same way; a Claude
  lane on auto mode has no doubts, since auto mode allows or denies.

## Why

- `decisions/2026-11-12-10db-trusts-the-developer-and-contains-the-agent.md` item 4: a task that stops to wait on
  the builder is a bug; unattended work skips what crosses a limit, finishes the rest and leaves one Inbox item.
  A doubt is not a limit found: it is 10db not knowing, and the builder answering it is babysitting by another
  name, which that record turned down.
- On 2026-12-06 an Ampsio lane in a pull-request copy ran `make test-frontend-e2e` against its own copy. 10db's
  judge read Reading Secrets at 48% (unclear); the second opinion that had allowed the same target earlier in the
  run answered OpenRouter HTTP 429, so the call was skipped with no limit. The lane called `report_blocked`
  for a check, against its brief, and the run sat HELD overnight until the builder pressed Run These Now. The
  project's gate runs the same checks in the copy; the skipped check was never the whole job.
- Kept: a skip at a named limit, or a judge's refusal, still holds when the step can't do its job without it,
  as the amended record says. That is the case the record's "a task fails only when the skipped action was the
  whole job" covers, now held instead of failed.
- Turned down: holding on a doubt and retrying the judge later. It keeps the run waiting on a judge outage, and
  a retry is the second opinion's own concern.
