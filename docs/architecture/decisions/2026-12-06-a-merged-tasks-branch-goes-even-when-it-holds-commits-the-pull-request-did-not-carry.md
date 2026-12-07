# A merged task's branch goes even when it holds commits the pull request did not carry, once its tip is kept

- **Date:** 2026-12-06
- **Amends:** `2026-10-30-finished-tasks-leave-no-local-branch.md`,
  `2026-10-30-merged-branch-sweep-isolates-failures.md`

## Decision

- **Not carried.** When a merged pull request's head is here and the local `10db/` tip is neither it nor behind
  it, `removeMergedBranches` (`delivery/branch-sweep.ts`) keeps the tip at `refs/10db/abandoned/<batch id>`
  (`keepTip`), deletes the branch, and posts one notice naming the ref and the `git branch kept/<branch> <ref>`
  that brings it back. The remote-tracking ref goes with it only when the head carries its tip or it is at the
  tip just kept.
- **Still stays:** a branch git has checked out (tried again at the next round); one whose pull request head
  can't be had; one git refuses to delete; a pass's branch until the pass settles.
- **Said once.** Why a branch stays is logged as `merged branch kept`, once per batch, tip and reason while the
  daemon runs; a failure to sweep one is logged once the same way. A head that could not be fetched is not
  fetched again until the branch moves, the commit turns up or the daemon restarts. Nothing is stored.

It is the daemon's own git work, the same on every account kind.

## Why

- Six merged tasks' branches were swept every two minutes and at every start, 1,657 log lines in one day. Local
  tips held commits that what was pushed did not: the branch had been finished and pushed from another copy, so
  the local commits were never in the pull request and never would be.
- With the tip kept, deleting loses nothing, as for a cancelled or abandoned task's branch
  (`2026-12-06-a-cancelled-or-abandoned-tasks-branch-is-deleted-and-its-tip-kept-under-refs-10db.md`).
- A head that can't be had still keeps the branch: nothing says whether it holds anything more, and a notice
  claiming it does could be wrong.
- Turned down: a stored record of each branch left, which the few that can still stay do not earn; one line per
  restart is enough.
