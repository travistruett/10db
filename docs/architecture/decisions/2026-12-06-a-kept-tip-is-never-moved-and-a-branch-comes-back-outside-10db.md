# A kept branch tip is never moved, and a branch comes back under `kept/`

- **Date:** 2026-12-06
- **Amends:** `2026-12-06-a-cancelled-or-abandoned-tasks-branch-is-deleted-and-its-tip-kept-under-refs-10db.md`

## Decision

- **A kept ref is created, never moved.** Before a branch is deleted, its tip is kept with `keepTip`
  (`delivery/kept-tip.ts`) through `Git.keepRefIfAbsent`: each run's or batch's ref under `refs/10db/landed/` or
  `refs/10db/abandoned/` is made only when it does not exist yet. When every one already keeps another commit, the
  tip is kept beside the first at `<ref>-<12 hex of the tip>`; when even that fails, the branch stays. Lane branch
  names hold only the last 8 hex of a run's id, so two runs can share one, and overwriting the first run's ref with
  the second's tip would leave the first run's commits to git's gc.
- **The restore command names a branch outside `10db/`.** The notice for a deleted abandoned branch says
  `git branch kept/<branch> <ref>`. A restored `10db/` branch would be deleted again by the next sweep;
  `removeBranch` never touches a name outside `10db/`.
- **An abandoned batch's tip is kept whenever it is past its base**, even when another ref holds it: a
  remote-tracking ref can go at the next `fetch --prune`. A closed batch's branch past its base is deleted only
  when another local branch holds its tip.
- **Delete Branch keeps the tip too.** An answer to a "Delete X?" or "was not deleted: it is checked out" card still
  open from before keeps a tip past the base at the batch's abandoned ref before the branch goes. The startup sweep
  (`settleAbandonedBranches`) leaves a batch only when the builder's latest answer on its card was Keep, so a
  Delete Branch git refused is carried out once the branch is free.
- **A failed run's branch stays while Retry can still take it**, as `neverRetried` (`team/steps.ts`) says: the run
  is its task's latest and the task is not cancelled. `retryWorkstream` refuses with the same predicate.

## Why

Round 1 of the review of the change that started deleting these branches found that the restore it printed did not
last, that `keepRef` could overwrite another run's kept tip, that a Delete Branch answer still lost commits, and that
a tip held only by a remote-tracking ref was not kept. Each fix keeps the rule of that change: no branch goes unless
its commits stay reachable from a ref no sweep moves.
