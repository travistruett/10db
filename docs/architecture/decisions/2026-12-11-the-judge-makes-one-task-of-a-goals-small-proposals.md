# The judge makes one task of a goal's small proposals

- **Date:** 2026-12-11

## Decision

- Convert (Accept) asks the judge (`task_merge`) whether some of a goal proposal's tasks should be one task,
  before its one write. One yes/no question per group, one `assess` call each, on by default at the 0.8 floor.
- Rules go first, and only a group they pass is asked about. Its tasks are size S, name the same areas and add up
  to under 3 estimated hours; none has an external issue, a plan section, a builder's edit, or a pending
  landing, question or attachment naming its key; none was split back before; and the goal's dependencies stay
  free of cycles with the group as one. A goal row pinned whole, imported, or with its task list pinned is not
  asked about.
- At or above the floor the group is written as one task under its first key: the titles joined, each task's text
  under its own heading, the criteria together. Anything else (under the floor, a fallback, no judge, a goal row
  that changed while the judge was asked) leaves the tasks as proposed.
- The builder splits it back from the accepted goal (Split Back, `POST /shapes/:id/tasks/:taskId/split`) while
  nothing has started the task. Each part takes its text from the plan, so edits to the one task are lost, and
  those tasks are not asked about again.
- Accept and Start leaves a task made from several on the Board, and the tasks waiting on it with it, so it can
  still be split back. The Accept window says which stayed and why; the builder starts it when ready.
- Every call is a `judge_calls` row, listed on Settings › Decisions with the task it made: `one_task` or
  `separate`, `acted` or `below_floor`, or the fallback. A merge that was never written (Convert refused, or the
  row changed) reads `stopped`; one the builder split reads `overridden`.
- The merge is recorded in app settings (`task-merge:<taskId>`, `task-merge-split:<proposalId>`), with a
  `shape_links` row for each plan key. There is no migration.
- A merged task's lane time is left out of what Plan measures its size estimates against.
- Every account kind answers it: API accounts directly, and Claude and ChatGPT plan logins in a session. Accept
  waits for the answers, no longer than one call's timeout, since the groups are asked at once: 4 seconds on an
  API account, a minute in a plan login's session.

## Why

A plan often states as two or three tasks what one agent would do and one reviewer would read as one change, and
each task costs its own lane, review and landing. Whether small tasks are one change is a judgement about their
words, which rules cannot make; rules can say when merging is safe to consider, so they bound what is asked.
A task something else names by its key keeps that key as its own, which also leaves Split Back little to
re-point. Accept and Start holds the merged task because the judge is asked at Accept: the builder has not seen the
merge when they press it, and a started task can't be split back.

Turned down: not merging when the Accept also starts (the Accept window's main button would then never merge); asking inside the write (the write is synchronous, and a judge call must not hold it); one call with
a question per group (splitting one group back would mark every group's call overridden); Undo Accept as the way
back (it takes the whole Accept, not one merge); a table for the record (two app settings hold it, and a schema
change cannot be reverted).
