# A gate never waits for a fix task that a held run blocks

- **Date:** 2026-12-07
- **Amends:** `decisions/2026-12-02-a-gate-failure-is-charged-to-whoever-caused-it.md` (row 4: when files nobody
  owns are the run's own)

## Decision

A lane's gate does not wait for the project's fix task when the task needs a claim the run itself keeps, **or
one a gate-held run keeps** (`runner/gate-fix-blocked.ts`). The failure is then the run's own: it uses an
attempt and goes back to work. The task asked about is the one already filed for the failure, when it has not
landed, else the one that would be filed.

It is asked three times, by one function: when the failure is charged; again as the hold begins, with no await
between, for two runs that read their facts before either held; and at each poll of the wait, for a run that
comes to be held after the wait began.

The ship gate keeps waiting for its fix task. A ship keeps no claim, so no held run can be waiting on it, and
the run that keeps the area moves on without it.

This is daemon work with no provider session, so a Claude plan, Claude through Bedrock or an API key, and a
ChatGPT/Codex plan behave the same.

## Why

A held run keeps its claims. Two runs whose gates failed on each other's files could each file a fix task that
needed the other's area and wait for it, until the builder cancelled one.

The cost: a run is charged an attempt even when the held run that keeps the area would have moved on by itself,
for instance after a crash's timer.

Turned down: a hold that waits for the other run to let go of the area (two such holds wait on each other unless
each works out what the other waits on); releasing a held run's claims (another run could then write in files
the held run has yet to check).
