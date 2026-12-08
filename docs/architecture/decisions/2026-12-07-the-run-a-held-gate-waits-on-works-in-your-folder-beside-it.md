# The run a held gate waits on works in Your Folder beside the held run

- **Date:** 2026-12-07
- **Amends:** `decisions/2026-12-02-one-task-at-a-time-works-in-the-shared-folder.md` (which runs ask for the
  folder claim)

## Decision

A run asks for no folder claim at its launch when a held gate waits on it (the fix task for files nobody owns,
or the owner of another task's files) **and the run that keeps the folder claim is itself gate-held**
(`Runner.joinsHeldFolder`). It still asks for its areas and every other claim. Its first start also gives way to
no chat that only waits for the folder; a chat's running turn or a takeover still keeps it out.

It is asked at each launch, so a run queued again between its steps joins again while the holder is still held,
and waits its turn as any folder run does once the holder is not.

This is daemon work with no provider session, so a Claude plan, Claude through Bedrock or an API key, and a
ChatGPT/Codex plan behave the same.

## Why

A held run keeps the folder claim and cannot finish until the run it waits on has worked, which asked for the
same claim. One held run was enough to stop both until the builder cancelled one. A waiting chat added a second
loop: it waits for the held run, and the fix task's first start gave way to it. Areas and hazards need no rule
of their own: `decisions/2026-12-07-a-held-gates-fix-task-needs-more-claims-than-its-areas.md` keeps a gate from
waiting on a fix task that needs a claim a held run keeps.

The cost: both tasks' work is in the folder during the hold, so the joined run's gate reads the held run's
commits and a failure on them is judged like any other. Such a failure can be charged to the joined run, which
cannot claim those files while the held run keeps their area; a gate that waits on a fix task stops waiting only
if the task's session asks for that claim. A held run starts no session, but one the builder cancels or takes
over while the joined run works frees the folder claim, and another folder task may then start beside it.

Turned down: charging the held run an attempt when the fix task needs the folder it keeps (every unowned file in
Your Folder would be charged, and no fix task would ever run); moving the held run's work out of the folder (it
is in the middle of its check).
