# A lane run holds its claims while its work is in the shared folder, and parks before it lets go

- **Date:** 2026-12-02
- **Amends:** `decisions/2026-11-26-a-commit-directly-lane-commits-on-its-own-branch-until-its-gate-passes.md`,
  `decisions/2026-11-28-a-run-blocked-on-a-prerequisite-waits-as-a-queued-run-behind-a-dependency.md`,
  `decisions/2026-11-27-a-task-that-gives-up-a-claim-in-a-shared-checkout-keeps-its-edits.md`,
  `decisions/2026-11-27-a-claim-deadlock-is-broken-by-the-later-asker-yielding.md`,
  `decisions/2026-12-02-a-failed-lane-run-gives-up-claims-a-queued-lane-waits-for.md`

Built in #1228; the plan is `~/Agents/notes/10db/plans/2026-12-02-lane-claims-cover-their-work.md`. A builder
take-over of a run mid-park is not built: no run enters `TakenOver` today.

## Decision

**Partition.** Every path of a project has at most one owning claim: all of the hazards whose globs match it, else
the first area in the project's area order whose globs match it (the catch-all last, as today), else none. The guard's
judge lets a run write a path only while it holds the path's owning claim, and every reader of "whose file is this"
asks the same rule. A run that holds `home` and needs a file that `src`, earlier in the list, also matches asks for
`src`. Pass pages keep their own rule (a page's files are its page's).

In a project whose runs share one checkout (Your folder), for every lane run (`laneBranchOf(row) !== null`):

1. **Hold.** A lane run never lets a claim go while the folder holds its work under that claim. Its work is every
   changed path whose owning claim it holds, and every changed path its lane's commits changed that no run owns.
2. **One owner.** Because the partition gives each path one owning claim and claims are exclusive, each changed path
   in the folder has at most one owner: the unfinished run in the folder that holds its owning claim. A changed path
   no run owns is nobody's: never charged to a run, and named to the builder once.

**Park.** Where a lane run must let go of its claims, it is parked first: what the folder holds of its work is
committed onto its lane (`10db: unfinished work kept`), the lane's tip and the claims that own the parked paths are
recorded as the task's kept work, each path goes back to the base's version, and only then are the claims released.
Each step can run again after a crash and come to the same end. A run is parked only while it has no live session.

A run owes a park, read from its state and never from memory, when it is a lane run that is not running, holds
claims, and is failed, cancelled, queued waiting on a prerequisite, queued waiting on a claim, queued behind another
run after a claim deadlock, or queued or paused while a waiter needs one of its claims. A run waiting on a person
keeps its claims while the folder holds its work (unchanged), and a queued run whose next step is its gate is never
parked (a failed or cancelled one is).
The scheduler parks what is owed on its tick, one park per task at a time, on the project's Cut queue under the
folder's git hold; a restart loses only the in-flight park, which the next tick owes again.

A run's next start asks for its task's areas, its claim waits and its kept work's claims; its kept work goes back
(`putBackAtStart`) only for paths whose owning claim it now holds, and the rest stays saved and is named. A new start
of a task takes the claims of the task's own older failed or cancelled run at its launch, even when that run's park
was held: that work is the task's.

A live session that must give up a claim over its work (the later asker in a claim deadlock) hands off instead: it is
asked to commit, call `write_handoff` and end its turn, and is then queued behind the other run and parked. A session
that has not ended its turn within 5 minutes is stopped as a stall is.

A park that cannot finish (the folder is off the base, git fails, a file changed under it) keeps the claims: the run
still owns its files. The next owed tick retries it after 5 minutes, and at daemon start. A folder off the base raises
one project card that names the runs waiting on it.

## Why

On 2026-12-01 and 2026-12-02 in Ampsio, every shared-folder failure traced to one hole: a lane run let its claims go
while its files stayed in the folder (a wait on a prerequisite or a claim, a cancel, a claim taken from a queued run).
Another run then claimed the area and was charged with those files until it failed (6f94f95c), its take-out swept them
(c71ff24116ff), its gate ran on them or timed out on them (AMP-144), or the shared app broke on a half-present generated
client (`:8800` returned 500). Byte matching against other lanes' commits (#1204, #1208) caught the exact copies but
not a file merged by a put-back or regenerated whole by another lane. Ownership by claim needs no matching.

Areas overlap in Ampsio: 7 pairs share tracked files (`src` and `home` share 16), and today the judge lets a holder of
either write them, so two runs could own one file. The builder chose the partition (2026-12-02) over making
overlapping areas conflict: it keeps every non-overlapping pair concurrent, needs no file listing, and makes the
judge and the owner rule one rule.

Turned down:

- **Overlapping areas conflict.** Needs a tracked-file listing kept current, misses untracked files, and seven pairs
  could chain most of Ampsio's areas into one lock.
- **Keep waiting runs' claims.** The prerequisite usually works in the same area and would never start, and two queued
  runs could hold what each other waits for.
- **Match bytes better.** Every match rule found so far had a case it missed. Byte matching stays as a backstop for
  work left before this ships.
- **Park a run waiting on a person.** The builder often answers by looking at the work in the running app.
- **Give a failed run's claims to a waiter when its park cannot finish.** That is the hole this closes; the waiter
  waits and the card says how to free it.
- **Move every lane to a worktree.** Researched separately
  (`~/Agents/notes/10db/2026-12-02-worktree-performance-research.md`); it may come later as an option, not instead.

Cost: a parked run's work leaves the folder while it waits, so the builder's app shows it only while it runs; edits
the builder makes by hand in a parked run's files go onto its lane with them; each park and put-back is git work
under the folder's git hold. The plan measures both on Ampsio.
