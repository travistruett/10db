# Close finishes a task a pass left behind

- **Date:** 2026-12-11

## Decision

An open task in no pass whose latest run is the cancelled one a Workbench pass left it with (a Take Out, or
the pass's Abandon) offers Close Task on its card menu and in its drawer, and `POST /tasks/:id/close` marks
it Done, not Cancelled. It leaves any column it was parked in and keeps any saved work. The tasks waiting on
it are not a reason to refuse or to ask: a Done task holds nothing up, so the Board shows no release dialog
and every dependency link stays. The Board offers no Remove for it.

The cancelled run in the left pass's batch no longer says where the task stands or where its work is, even
once that pass ships: the task's column, what waits on it, its goal's progress and its pull request all read
it as being in no batch.

Any other cancelled task is closed no differently than before: Close refuses it.

## Why

A builder abandoned a pass and could not close one of its page tasks, whose work had already shipped another
way: the Board showed the task as one with no run, so it offered neither Close nor Remove, and the daemon
refused both. Done is what the builder means by closing such a task: the Board's history keeps it, and what
waits on it moves on.

Turned down: showing the cancelled run again, which brings the pass's branch and actions back onto a task
that left them; and letting Close accept every cancelled run, which would let the task CLI finish tasks no
card offers Close for.
