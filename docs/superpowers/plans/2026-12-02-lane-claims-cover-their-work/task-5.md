# Task 5: startup sweep and unowned paths

Read the plan index's Brief and Global Constraints first. Decision: "every changed path … at most one owner" and the
park paragraph.

## Files

- `apps/daemon/src/runner/lane-park.ts` startup scan; `apps/daemon/src/recovery/recover.ts`.
- `apps/daemon/src/inbox/` one new notice kind for unowned changed paths in Your folder.

## Behaviour (state-table row 11)

- At daemon start, after recovery: every unfinished lane run with no active claims whose lane-changed paths are still
  changed in the folder is parked (`ParkReason` `failed` for FAILED runs, else `taken`). This heals work left by builds
  before this one (Ampsio today: AMP-144's sources files, AMP-6's plans files).
- Changed paths `folderOwners` gives to nobody and that match no lane's commits are named once on one project notice
  ("Files in Your folder no task holds"), with Keep and Put Back answers; nothing is charged to a run for them.

## Tests

- Real-pipeline test: a queued lane run with no claims and its committed file in the folder is parked at start (file
  out, kept work recorded). Value card: why_new=recovery (core).
