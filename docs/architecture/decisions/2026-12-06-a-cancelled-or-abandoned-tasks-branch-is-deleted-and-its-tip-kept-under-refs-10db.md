# A cancelled or abandoned task's branch is deleted, and its tip kept under `refs/10db/abandoned/`

- **Date:** 2026-12-06
- **Amends:** `2026-12-04-a-done-lane-runs-branch-is-deleted-and-its-tip-kept-under-refs-10db.md`,
  `2026-12-01-a-branch-with-nothing-unique-on-it-is-cleaned-up-without-a-card.md`

## Decision

- **Lane branches.** The sweep of `10db/lane/<id>` branches (`sweepEndedLaneBranches`, `delivery/branch-sweep.ts`)
  deletes a branch once every run pinned to it has ended for good: `DONE`, `CANCELLED`, or `FAILED` with its task
  closed (done or cancelled), so no Retry can need it. A Done run's tip is kept at `refs/10db/landed/<run id>` as
  before; a cancelled or failed run's at `refs/10db/abandoned/<run id>`. The branch stays while any of its runs is
  queued, held, starting, running, verifying, waiting, paused or failed with its task open; while a run still holds
  claims (it owes a park that writes to the branch); while its task has saved work; when no run names it; and when
  git has it checked out.
- **Readers.** `laneTip` takes the branch, else the landed ref, else the abandoned ref, so the Changes view and a
  task's changed files read a cancelled run's commits as before. `resolveLaneOwner` looks for a commit under both
  prefixes.
- **When.** The sweep runs in the project's delivery queue when one of its lane runs becomes `DONE`, `CANCELLED` or
  `FAILED`, and once for every active project after startup recovery. A failed run's branch whose task closes later
  goes at the project's next sweep.
- **Abandoned batches.** `settleBranch` deletes an `ABANDONED` batch's `10db/` branch that holds commits found
  nowhere else too, after keeping its tip at `refs/10db/abandoned/<batch id>`, where the branch-offer card used to
  ask. It runs when the batch is abandoned and, for a batch whose worktree is gone, at startup
  (`settleAbandonedBranches`). The notice that says the branch went names the ref and the `git branch <name> <ref>`
  that brings it back, and an offer card still open from before is withdrawn. One whose card was answered Keep is
  left. A branch git has checked out stays without a card and goes at the first startup after it is free.
- **Never touched:** a pass's batch branch (its pages and pull request live there), a CI fix batch's branch, a
  closed batch's branch holding commits found nowhere else, and anything on origin. Only local branches go, with the
  remote-tracking ref 10db's push left when it is at the deleted tip or held elsewhere.
- The refs are not removed.

It is the daemon's own git work, the same on every account kind.

## Why

- The builder asked why abandoned and cancelled work leaves branches behind. Ampsio had 22 local `10db/` branches:
  19 lane branches of cancelled or failed runs, and three branches of abandoned batches, two of them waiting on a
  "Delete X? It holds N commits" card.
- That card was a one-way-door question because deleting the branch lost the commits. With the tip kept under
  `refs/10db/`, which no branch list shows and git's gc keeps, deleting loses nothing and one command undoes it, so
  there is nothing left to ask.
- A failed run whose task is open may be retried on its branch, so it stays; once the task is closed nothing runs
  it again.
- Turned down: deleting with nothing kept, which would lose work the builder may want; and keeping these tips under
  `refs/10db/landed/`, which would name work that never landed as landed.
