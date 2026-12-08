# A held gate waits on a queued owner that has run

- **Date:** 2026-12-07
- **Amends:** `decisions/2026-12-04-a-held-gate-waits-while-its-owner-can-still-settle.md` (the last owner
  bullet: which queued runs are owners)

## Decision

A queued run is an owner (`runner/gate-foreign-owner.ts`) when its next action is `uncommitted`, `fix`, `merge`
or `verify`, **or** its task has run a session in any of its runs. The second covers a run a stall restart, a
daemon restart, a crash or a usage pause queued while it was writing, whatever it does next, and a run queued
between steps.

Either way, its task needs no claim that a task in the chain or a gate-held run keeps. A run with no lane branch
may have been restarted before it was parked on what it asked to wait for, so for such a run:

- A claim it asked for and waits on counts with its task's claims.
- If it waits on a prerequisite and its next action is none of the four, it is no owner.

A lane run needs neither rule: the scheduler's park takes its files out of the folder.

A task that never ran a session is still no owner. This is daemon work with no provider session, so a Claude
plan, Claude through Bedrock or an API key, and a ChatGPT/Codex plan behave the same.

## Why

A restarted run is queued to go on with its session (`resume`, `continue_from_handoff`, `start`, `feedback`,
`answer` or `revise`) with its files still uncommitted. The held run reran its gate before the owner launched and
was charged an attempt, or had a fix task filed, for files that were not its own.

The next action alone can't tell: `start` is also what a never-run task has. The question is asked of the task,
not the run, because a retried run takes over the earlier run's claims and files.

With no lane branch, nothing parks a restarted run that still holds its claims. Counted as an owner while it
waits for the held task, or for a claim the held run keeps, both would wait for ever. The cost is that such a run
is also no owner when its prerequisite is a third task.

Turned down: adding `start` and the others to the four (a never-run task would become an owner); a new column or
flag saying the run wrote (the session rows already say it).
