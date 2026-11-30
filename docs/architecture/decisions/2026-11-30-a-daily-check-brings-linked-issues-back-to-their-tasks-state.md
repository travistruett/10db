# A daily check brings linked issues back to their task's state

- **Date:** 2026-11-30

## Decision

Once a day (five minutes after the daemon starts, then every 24 hours) 10db checks each linked Linear issue
against its task. The check is a new kind of owed update, `reconcile`, on the Linear reporter's existing run,
not a Linear client of its own.

- **Which tasks.** In each active project that reports to Linear: a task that holds a Linear link itself, has at
  least one update of its own, has none pending, and whose state names a step the project's convention (or the
  default) can move for. A running task is `started`, one waiting on someone `waiting`, one with its pull request
  open `review`, a done task with a landing told `landed`, a failed or cancelled run `failed` or `cancelled`. A
  task that is queued, held, never run, or done with no landing names no step and is not checked. An ended step
  is checked for 7 days after the task's last update; a live one for as long as the task is in it. A default
  move is not checked while the builder's note steers status.
- **What a check does.** One row per task per UTC day. The reporter's session reads the issue's status, its
  team's statuses and its labels, hands them to `report_linear_post` with no comment, and makes the one
  `save_issue` 10db answers, if any. The issue already in its step, label included, is not touched.
- **Hand moves.** An issue whose status differs from the one 10db last set was moved by the builder, and the
  check leaves it alone: no status and no label, whichever way the task's step lies. Drift the check fixes is
  10db's own move that never reached Linear, so the issue still sits where 10db left it. Every other update
  follows the same rule.
- **Failure.** A check whose run fails or is held for a sign-in is withheld (`check did not run`) and dismissed.
  It does not retry or show on the "Linear Updates Need You" card; the next day's check looks again.
- **The Inbox line.** When a project's checks have all left the queue and at least one changed an issue, 10db
  posts one notice naming them: "The daily Linear check moved 2 issues back to their tasks' state: AMP-1 to In
  Review with the label Ready for Release, AMP-2 to In Progress." Only a status or label Linear took counts.
- **Providers.** The check runs in the reporter's session, so it behaves the same on a Claude plan, Claude
  through Bedrock or an API key, and a ChatGPT/Codex plan, including going out through another signed-in account
  when the project's own is out of Linear.

## Why

The reporter's run already reads the issue, picks moves in one pure place (`pickStatusMove`) and is guarded so
only the picked status and label can be set. A second path to Linear would repeat the sign-in handling per
provider and need its own guard.

The task's state, not the newest recorded update, names the step: the newest update never brings an issue back
from the waiting step once the run goes on, and nothing queues an update when a pull request opens.

Turned down:

- Retrying a failed check with the reporter's backoff: daily rows would pile up on its Inbox card.
- A notice per check, or one re-posted as each check settles: several lines for one sweep.
- Storing the issue's labels or the sweep's changes in the database: the labels in Linear are the truth, and the
  cost of losing the in-memory list on a restart is one missing Inbox line, not a missed move.
- Moving a hand-set issue on when the task's step sits further on: the builder may have moved it back on
  purpose (pulled from a release, say), and the next day's check would undo that.

Known limits: each check is one small session a day per checked task on the builder's account; a status changed
by Linear's own automation reads as a hand move; a step's label is not taken off when the issue leaves the step;
a task whose follow-up is running is checked against its own state, not the follow-up's.
