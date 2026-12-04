# A Done lane run's branch is deleted, and its tip kept under `refs/10db/`

- **Date:** 2026-12-04
- **Amends:** `2026-11-26-a-commit-directly-lane-commits-on-its-own-branch-until-its-gate-passes.md`

## Decision

- A `10db/lane/<id>` branch is deleted once every run pinned to it is `DONE` and none of those runs' tasks has
  saved work (`sweepLandedLaneBranches`, `delivery/branch-sweep.ts`). A run is done only after it landed or had
  nothing to land. The branch of a run in any other state, failed and cancelled included, is never deleted, nor
  is a branch no run names or one git has checked out.
- Before the branch goes, its tip is kept at `refs/10db/landed/<workstream id>` for each of those runs. A reader
  of a run's commits takes the branch, else that ref (`laneTip`), so the Changes view, the task's changed files
  and the lookup of a commit's owner (`resolveLaneOwner`) answer as they did with the branch there.
- The sweep runs for a project when one of its lane runs becomes `DONE`, and once for every active project after
  startup recovery, which takes the branches already built up. It runs in the project's delivery queue.
- The refs are not removed.

It is the daemon's own git work, the same on every account kind.

## Why

- A lane branch per run otherwise builds up for ever in the builder's branch list.
- A ref under `refs/10db/` shows in no branch list, and keeps the run's commits from git's gc, so deleting the
  branch loses nothing.
- Turned down: deleting the branch with nothing kept, which would leave a finished run's Changes view empty, and
  deleting it inside the landing, which would miss the branches already there and a crash between the landing and
  the delete.

Known gaps:

- the branch of a task whose saved work is discarded after its run was done goes at the project's next done lane
  run, or the next daemon start;
- Cancel and Abandon still leave a run's files and branch.
