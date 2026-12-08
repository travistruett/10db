# A run that waited on a prerequisite restarts on the base, or does not start

- **Date:** 2026-12-07
- **Amends:** `decisions/2026-10-29-gate-with-base.md` (Shared mode never merges) and
  `decisions/2026-11-02-a-lane-starts-on-the-base-as-it-is-now.md` (Your folder is never merged into; nothing stops
  the lane; only a lane with no `baseHead` is brought up to date). `decisions/2026-10-30-migrations-hazard-takes-the-base-first.md`
  is unchanged.

## Decision

A run **waited** when its last session was told to wait by `wait_on_prerequisite`, or the run parked on a
prerequisite after that session began. Both are read from what is recorded, so a restart or a Retry that has started
no session still counts. A session told to wait parks even when the prerequisite has landed by the time its turn
ends.

Before a waited run's next session, `BaseUpdates.atLaunch` brings the base into its checkout:

- **A copy** takes it by the usual base merge. A conflict an implement step can settle is left as markers and the run
  goes to its merge step. An earlier base merge still waiting on a session, its markers resolved or not, does not
  answer for this one: the newer base is merged on top, and the earlier merge's markers and generated directories
  carry into it.
- **Your folder** takes it too: the base is merged into the batch's branch with nothing settled (no markers, no
  directory taken from the base, no stash, install or regeneration). Uncommitted edits the merge does not touch stay.
- **A base that can't be brought in** (a failed fetch, a conflict no merge step can settle, uncommitted or untracked
  files in the way) fails the run once as `base_not_merged`, naming why and the files, and offering Retry. No session
  starts without the work.
- **A CI fix batch** is still left on the head its pull request's checks failed on.

`wait_on_prerequisite` on a finished prerequisite says "carry on" only when the caller's checkout has the work: the
run has no batch, the prerequisite ran in the same batch, or the checkout holds the base as origin has it now
(`BaseUpdates.holdsBase`). Otherwise it answers `waiting: true`, so the run restarts as above; a CI fix batch is told
it can't take the base, and to `report_blocked` if the fix needs the work.

A gate still never merges into Your folder, and a launch that follows no wait behaves as before. All of this is the
daemon's, so it is the same on every kind of account.

## Why

- A run that waited has a checkout older than the work it waited for. Starting it there sends the agent to redo that
  work or to be told it landed while the files lack it. Stopping with a card costs the builder a click; starting stale
  costs a session and may ship the work twice.
- Merging into Your folder changes the builder's branch and files under them, and under other lanes of the batch,
  which is why a gate does not. A run that waited asked for exactly that work, and a merge git can make cleanly loses
  nothing.
- Settling a conflict for Your folder was turned down: markers would sit in the builder's files, and taking a
  generated directory from the base could silently drop a migration.
- Stashing the edits in the way was turned down: a failed restore would lose them.
- Comparing the whole base, not the prerequisite's commits, can park a run once more than it needed when unrelated
  work moved the base. It needs no record of which commits were the prerequisite's.
