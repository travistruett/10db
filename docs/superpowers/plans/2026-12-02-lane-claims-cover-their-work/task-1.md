# Task 1: one owner function for the shared folder

Read the plan index's Brief and Global Constraints first. Decision: "Decision" (the two rules and "every changed path
in the folder has at most one owner").

## Files

- New `apps/daemon/src/delivery/folder-owners.ts`, exported from `delivery/index.ts`.
- `apps/daemon/src/runner/claim-yield.ts` (`claimedChanges`), `apps/daemon/src/runner/lane-take-out.ts` (`theirs`),
  `apps/daemon/src/runner/gate-foreign-owner.ts`, the watcher's foreign-write holder check (`watcher/watcher.ts`,
  `withoutCommitted` callers) and the landing's waiting-files check
  (`decisions/2026-11-28-a-landing-that-waits-on-files-says-who-wrote-them-and-can-save-and-clear-them.md`).

## Interfaces

Implements `folderOwners` exactly as in the index. An owner is the unfinished run (not DONE or CANCELLED, in the
project's own folder: `worktreePath === null`) whose active claims cover the path (`findClaimed`). With task 3's
exclusive coverage at most one run qualifies; if more than one does (work left from before this ships), return the one
whose lane committed the path's current bytes (`pathsLanesCommitted`), else the earliest claim, and log a warning once
per path.

## Behaviour

- `claimedChanges(row)`: the changed paths the folder says `row` owns, less its start dirt (unchanged), less paths equal
  to its own lane tip (unchanged). Paths owned by another run or by nobody are never `row`'s.
- Take-out `theirs`: paths `folderOwners` gives to another run. A path owned by nobody is left in the folder and listed
  in `left`, never taken.
- `gate-foreign-owner`: the owner is `folderOwners`'s answer for the failing files, any unfinished run, not only one in
  `CAN_SETTLE` (a queued owner still settles its files when it runs or is parked).
- Calls `git` once per call for the whole path set (reuse `changedPaths` and the private-index hashing), never per run.

## Tests

- One unit test of `folderOwners` on a real git repo in a temp dir with a real SQLite store: two runs, overlapping and
  non-overlapping claims, a path no claim covers. Value card: protects=one owner per changed path; why_new=claims
  (core).
- Existing tests that read `claimedChanges`, take-out and gate-foreign-owner stay green unchanged.
