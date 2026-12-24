# Trying a task is a panel that says how far its app is

- **Date:** 2026-12-23

## Decision

A task whose app can run has a block of its own near the top of its Brief, not a button beside the headline's. It
says what starting takes, and while the app comes up the step it is on and the last line it printed. Once it runs
the block gives the address, opens it and stops it. A start that fails leaves its reason and the end of its output
there until the next try. The task's code opens in the builder's editor from the same place.

The daemon keeps how far a start is and why the last one failed, in memory (`pictures/copy-preview.ts`), so every
window says the same and a drawer that was closed picks the start up again. The builder can end a start.

Open in Editor is offered only for the copy the task's work stands in. A copy 10db cut to run the app is removed
when 10db is done with it, with whatever was typed in it, so it is never offered to edit.

A task whose branch is gone while its pull request still waits to merge is refused, instead of run at its base: the
base has none of its work, and the builder would judge the wrong app.

## Why

A copy with containers and a database of its own can take minutes to come up. The one small button said nothing in
that time but "Starting", and a failure was a notification that left with its reason. The builder took the strongest
thing 10db does with a finished task, running it beside their own app, for an afterthought.
