# A lane run holds its claims while its work is in the shared folder, and parks before it lets go

- **Date:** 2026-12-02
- **Amends:** `decisions/2026-11-26-a-commit-directly-lane-commits-on-its-own-branch-until-its-gate-passes.md`,
  `decisions/2026-11-28-a-run-blocked-on-a-prerequisite-waits-as-a-queued-run-behind-a-dependency.md`,
  `decisions/2026-11-27-a-task-that-gives-up-a-claim-in-a-shared-checkout-keeps-its-edits.md`,
  `decisions/2026-11-27-a-claim-deadlock-is-broken-by-the-later-asker-yielding.md`

Designed, not built; the plan is `docs/superpowers/plans/2026-12-02-lane-claims-cover-their-work.md`.

## Decision

In a project whose runs share one checkout (Your folder), two rules hold for every lane run
(`laneBranchOf(row) !== null`):

1. **Hold.** A lane run never lets a claim go while the folder holds its work under that claim. Its work is every
   path its lane's commits changed that the folder still holds changed from the base, and every uncommitted path it
   wrote under its claims.
2. **Exclusive coverage.** Two runs never hold claims that cover the same file. Two areas whose globs share a tracked
   file conflict as if they had the same name, and the whole-project page conflicts with every area.

From the two rules, every changed path in the folder has at most one owner: the unfinished run holding a claim that
covers it. A changed path no active claim covers is nobody's: never charged to a run, never committed or put back by a
run's take-out, and named to the builder once.

**Park.** Where a lane run must let go of its claims (it waits on a prerequisite, on another task's claim, on a person
with lane work, it is cancelled or abandoned, a claim is taken from it while it is queued, or it failed), it is parked
first. Parking runs only when the run has no live session. It commits what the folder holds of the run onto its lane
(`10db: unfinished work kept`), puts each of its paths back to the base's version, records the lane's tip as the task's
kept work, and then releases the claims in the same write that records the kept work. The take-out a failed run gets
today is the same operation with reason `failed`. A run that starts again takes its claims, and then its kept work is
put back (`putBackAtStart`), as #1222 does for a retried run.

A live session that must give up a claim (the later asker in a claim deadlock) is never parked under its session: the
yield instead asks the session to commit, call `write_handoff` and end its turn, and the run is parked when the session
has ended. The handed-paths record of `decisions/2026-11-27-a-task-that-gives-up-a-claim-in-a-shared-checkout-keeps-its-edits.md`
is then no longer needed for lane runs: nothing is handed, because nothing is left.

A park that cannot finish (the folder off the base, a git error) keeps the claims and raises one card for the run, as a
failed take-out does today.

## Why

On 2026-12-01 and 2026-12-02 in Ampsio, every shared-folder failure traced to one hole: a lane run let its claims go
while its files stayed in the folder (a wait on a prerequisite or a claim, a cancel, a claim taken from a queued run).
Another run then claimed the area and was charged with those files until it failed (6f94f95c), its take-out swept them
(c71ff24116ff), its gate ran on them or timed out on them (AMP-144), or the shared app broke on a half-present generated
client (`:8800` returned 500). Byte matching against other lanes' commits (#1204, #1208) caught the exact copies but
not a file merged by a put-back or regenerated whole by another lane. Ownership by claim needs no matching: when the
rules hold, there is nothing to match.

Overlapping areas exist in Ampsio: 7 pairs share tracked files (for example `src` and `home` share 16), so a run
holding `src` and another holding `home` can both write one file today. Conflicting on shared files keeps the owner
unique without asking the builder to redraw their areas.

Turned down:

- **Keep waiting runs' claims.** The prerequisite usually works in the same area and would never start, and two queued
  runs could hold what each other waits for.
- **Match bytes better.** Every match rule found so far had a case it missed (a merged put-back, a whole-file
  regeneration, a deletion).
- **Move every lane to a worktree.** It removes the question, but costs a running stack per lane on a machine that was
  already overloaded, and the builder loses one app showing all work in progress. Researched separately
  (`~/Agents/notes/10db/2026-12-02-worktree-performance-research.md`); it may come later as an option, not instead.

Cost: a parked run's work leaves the folder while it waits, so the builder's app shows it only while it runs; each park
and put-back is one git operation under the folder's git hold. The plan measures both on Ampsio.
