# A branch with nothing unique on it is cleaned up without a card

- **Date:** 2026-12-01
- **Amends:** `decisions/2026-10-30-finished-tasks-leave-no-local-branch.md`
- **Amended by:** `decisions/2026-12-06-a-cancelled-or-abandoned-tasks-branch-is-deleted-and-its-tip-kept-under-refs-10db.md`, for the abandoned-task branch card

## Decision

A card about a local `10db/` branch is raised only for commits found nowhere else, and it lists them. "Found
elsewhere" means reachable from another local branch or from a remote-tracking ref (`Git.refsHolding`); the
branch's own head and its own `origin/<branch>` do not count, since a deleted remote branch leaves the second
stale. What the branch holds that nothing else does is `Git.commitsOnlyOn`.

- **An abandoned task's branch** (`settleBranch`) is deleted when it is at its base or its tip is found
  elsewhere; the Activity line says where. Otherwise the `branch-offer:<batch>` card counts and lists only the
  commits found nowhere else. "Delete X? It holds N commits" therefore never counts commits that are on
  `origin/<base>`, however far behind the local base is.
- **A `10db/` branch no batch names** (`listStrayBranches`) is deleted when its tip is found elsewhere, with one
  Activity line (`branch-stray-deleted:<branch>@<tip>`) naming the tip and where it is. The
  `branches-without-batch` card lists the rest with their commits. A branch git has checked out that holds
  nothing of its own is left for a later sweep.
- **An abandoned pass** whose branch is wholly on its return branch or on that branch's remote-tracking ref
  moves the folder back to the return branch (`switchBack`, keeping uncommitted changes) and posts the pass's
  one Activity line, with no card. A refused move (an uncommitted change where it writes) leaves the card, with
  the reason.

## Why

- A branch whose commits are all on another ref loses nothing when it goes, so asking the builder is noise. The
  cards that were raised counted against a local base 65 commits behind origin and offered `git merge` of
  branches with nothing new.
- Remote-tracking refs are read as they are, never fetched: a stale one can only hide a commit from the
  "elsewhere" side if it lacks it, which keeps the card; the own `origin/<branch>` is left out because it may
  outlive the remote branch.
- Branches whose tips are equal are deleted one at a time, so the last one standing holds the commits and is
  listed, never lost.
- `10db/dry-run-<id>` branches are ordinary batch branches: `batchBranchName` is `10db/<slug of the batch
  title>-<last 8 hex of the batch id>`, and `startTask` titles a batch with its task's title. Nothing in 10db's
  code names a branch `dry-run`, so each is a batch (or its task) whose title slugs to `dry-run...`, started in
  that repository. Once its batch row is gone it is a stray, and the sweep above removes the ones with nothing
  unique.
