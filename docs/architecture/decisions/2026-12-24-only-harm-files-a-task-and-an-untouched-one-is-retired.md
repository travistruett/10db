# Only harm files a task by itself, and an untouched one is retired

- **Date:** 2026-12-24
- **Amends:** `decisions/2026-11-03-a-small-lane-proposal-files-itself-to-the-icebox.md`,
  `decisions/2026-11-04-a-step-files-at-most-the-follow-up-cap-by-itself.md`,
  `decisions/2026-11-18-a-judge-flags-new-tests-that-duplicate-or-fold-into-existing-ones.md` and
  `decisions/2026-12-11-the-judge-sorts-a-reviews-blockers-into-follow-ups.md`

## Decision

**The bar.** A session files a task with nobody asked only for harm (`FollowUpHarm`): something broken that a person
using the product would notice, lost work or data, a security hole, or spending past a limit. Wording, missing
tests, "prove it live", "measure it", refactors, accessibility, narrow widths and a rare race nobody has seen hurt
anything are not tasks.

- `file_follow_up` takes `harm` and `evidence`. A harm with no evidence is refused. No harm files nothing: the call
  is recorded, and its answer sends the session to its own report. The task's description opens with the harm.
- A small `propose` of a new task takes `harm` too, and one that would have filed itself files only with a harm.
  Without one the proposal is stored as rejected with the reason. One that names a risk or is over the size limit
  still asks the builder.
- What the builder asked for is theirs. `builderAsked` quotes their words, 10db finds the quote in their messages or
  answers on the task, and then files with no harm needed and no mark, so it is never retired. A quote found nowhere
  is refused.
- A call that files nothing does not count towards the step's cap.
- A review blocker the judge says can wait files no task. The work goes on and the finding stays on the run, where
  the Review page and the Linear comment show it.
- A test the judge flags files no task. The Review's brief still lists it; a run with no Review asks nothing.
- Unchanged, since what they file is broken or somebody waits on it: flaky tests, base-red, 10db's own defects,
  prerequisites, the retry-limit and acceptance fix tasks.

**Retiring.** Each night, once that night's backup has succeeded, 10db removes from a project's Icebox every task it
filed by itself 14 or more days ago that nobody touched, and leaves one Activity row with the count, the titles and
an Undo.

- "Filed by itself" is a mark on the task's creation event (`TaskFiledBy`). A task without it, which is every task
  filed before the mark existed, is never retired.
- "Untouched" is proved, not assumed. Every other event on the task must be a notice or carry the mark of a write
  10db makes by itself (`TaskAutoChange`), and no row in any table that points at a task may point at it, apart from
  10db's own criterion marks and flaky-test records. An edit, a move, a message, an attachment, a link, a run or a
  task that waits on it keeps it for good.
- Removing is the Board's own Remove: the row, its words and its history stay. A project is all or nothing.
- Undo puts them back in the Icebox, and a task put back is never retired again. The rule can be set to ask first;
  then a card offers Remove Them or Keep Them.

Every account kind behaves the same: the bar is in 10db's own tools, and retiring uses no model.

## Why

On 2026-12-23 the 10db project had 952 open tasks, 902 of them in the Icebox and 894 of those filed by sessions.
Since mid-November about 8% of such tasks were ever done, so the pile hid the few that mattered. Read against this
bar, 92 of the 551 tasks `file_follow_up` filed in the 30 days to 2026-12-24 would have been filed, about 1 in 6.

The session names the harm, rather than a judge asked about each call, because the session has the evidence. A wrong
"broken" costs one Icebox row for 14 days. `tool_ops` holds every call, filed or not, so the share that files shows
whether the bar holds.

Turned down: a second judge call per follow-up (cost and delay on every call, for a mistake that expires by itself);
a refusal that throws (a session retries or rewords one, and the call has nothing to fix); dating "untouched" by
`updated_at` (10db's own sizing and naming move it, and it cannot tell who wrote); an actor column on events (a
migration over the largest table, for what a mark on new rows gives); deleting the rows (nothing could undo it).
