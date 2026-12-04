# In Your Folder, a run waits on uncommitted files it can't be shown to have written, and never fails on them

- **Date:** 2026-12-04
- **Amends:** `2026-12-03-a-file-the-runs-session-could-not-have-written-is-not-the-runs.md` (a file the session may have written, but that none of the run's edits named, costs no attempt)

## Decision

In the project's own folder, a path is **known to be the run's** only when a finished edit call of one
of the run's sessions named it (`SessionWrites.runEdits`, carried in memory from one session of the run
to the next) and no commit of the run has taken it since: after a commit, a new change of the file may
be anyone's until a later edit names it. The runner reads each commit's `commit.recorded` paths where
the commit's finish arrives in the session's stream. The modification-time split runs first, as before.
When it leaves uncommitted paths in the run's claims and none of them is known to be the run's
(`noneKnownOwn` in `runner.ts`):

- The round uses no attempt and never fails the run, even at the retry limit. It is sent back while any
  path has not been asked about: one the last send-back did not name, or one a commit took after it. The
  session can commit files its own commands wrote, or name another writer's with `leaveUncommitted`.
- A run gets `FREE_UNPROVEN_ROUNDS` (5) such send-backs, counted in memory, so a writer that keeps
  adding files can't spend sessions without end. A round of only another writer's new edits is counted
  and sent as before.
- Once every path left was asked about, or the count is used up, no session is sent. The run stays
  Verifying (`holdUncommitted`): its queue line and one Activity notice (`uncommitted-held:<workstream>`)
  name the files and say what to do, and it keeps its claims. It reads the folder every
  `GATE_FILES_POLL_MS` and verifies again once none of the held paths is left: each committed, reverted,
  or written to again while no session could have written it, which sets it aside as another writer's.
  Cancel cancels it; a restart leaves it Verifying.

The waiting run has no session, so it counts as a held gate that owns nothing (`gateHold = []`): another
run's held gate never waits on it, and reads its held files as unowned, so two runs can't wait on each
other.

When at least one path is known to be the run's, the round is charged and can fail the run, as before.
A separate copy is unchanged: only the run writes there. A restart forgets the edits and the count, so
nothing is known to be the run's until a later edit names it: the run then waits rather than fails.
Claude (plan, Bedrock or API key) and Codex sessions both report edit and commit-tool calls, so they
behave alike.

## Why

Two shared-folder Ampsio runs failed `retry_limit` on 2026-12-03 on files other writers had left in
their claims; each fix attempt spent a session on files the run could not own. Setting aside by
modification time (merged at 15:28Z that day, after both failures) still charged a foreign file
written while one of the session's commands ran. From the code, it also charges one written before the
last session started and not set aside at the relaunch, and a deletion, which has no time. Time can
only clear a writer; an edit call is the only record that says the run wrote a file.

Your Folder running one task at a time (`ClaimKind.Folder`, merged 2026-12-03 01:33Z, before both
failures) rules out another lane's running session only if Ampsio's daemon ran that build, which is not
established. It does not stop the builder, their dev stack, or what an ended run left behind.

Turned down:

- Setting every unproven file aside and finishing: a run's shell writes are in no edit log, so its
  check would pass and the task ship without them.
- Moving the run to its own copy: far more machinery than waiting, which keeps every file where it is.
- A card that parks the run: `parkLane` would commit the other writer's files onto the lane's branch.

## Limits

- A run that is asked about files its own commands wrote (a formatter's output, a lockfile
  `install_dependencies` wrote) and leaves them uncommitted again waits instead of failing. Nothing is
  lost, and the notice says what to do.
- A run with one of its own edits uncommitted beside another writer's file is charged for the round.
- A file the run edited and then put back without committing it (`restore_committed`, or by hand)
  still counts as the run's if another writer changes it later.
- The waiting run keeps the folder, so other tasks that work there wait behind it. A fix task filed for
  its held files (by another run's gate) waits behind it too.
- `parkLane` still commits a held file onto the lane when the run is cancelled.
