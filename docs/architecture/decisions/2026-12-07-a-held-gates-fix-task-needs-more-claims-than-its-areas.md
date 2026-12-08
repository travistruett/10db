# A fix task a held gate would wait on needs more claims than its areas

- **Date:** 2026-12-07
- **Amends:** `decisions/2026-12-07-a-gate-never-waits-for-a-fix-task-a-held-run-blocks.md` (which claims the fix
  task needs, and which of the run's own are compared)

## Decision

The claims the fix task needs are:

- those for its areas;
- every hazard whose globs cover a failing file, which its session claims before it edits the file;
- every claim its run asked for with `request_claim`, was refused and left to wait on.

A lane's gate does not wait for the task when it, or a gate-held run, keeps any of them
(`runner/gate-fix-blocked.ts`). All of the run's own claims are compared, by kind and name, not only its areas.
The failure is then the run's own, as before. The last kind appears only after the wait has begun, so the poll
of the wait is what ends it.

This is daemon work with no provider session, so a Claude plan, Claude through Bedrock or an API key, and a
ChatGPT/Codex plan behave the same.

## Why

A fix task's areas leave out hazards. One whose session then asked for a hazard a held run kept parked on it,
while that run waited for the task, until the builder cancelled one. A session that asks for any other claim a
held run keeps ends the same way.

The cost: a run that keeps a hazard over the failing files is charged an attempt even when the fix would not
have touched them. It already keeps the hazard, so it can fix the file itself.

Turned down: comparing only the hazards over the files (a claim the session asks for later leaves the same
deadlock).
