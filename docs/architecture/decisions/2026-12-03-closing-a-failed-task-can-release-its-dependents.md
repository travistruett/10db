# Closing a failed task can release the tasks that wait on it

- **Date:** 2026-12-03

## Decision

Close and Remove take an explicit `releaseDependents` flag. Without it, a task that open tasks wait on is
refused as before (`TaskHasDependentsError`). With it, the task's dependency edges are deleted both ways in
the same write, the task is retired, each task that waited on it gets a `TaskChanged`, and the answer names
them (id and title). The daemon also withdraws each released task's `waits-on` card, and the closed task's own.
A task already cancelled with the flag has its leftover edges released, so a half-done close can be repaired.
The `10db-task` CLI offers it as `--release-dependents`. On the Board, a card's Close and the task drawer's Close Task and Remove offer it in a confirm, as "Close and Release N Tasks" or "Remove and Release N Tasks"; a card menu's Remove and Factory's bulk Close still refuse. A released
task goes back to planned work: Ready, or still waiting on another unfinished dependency. One that holds a
queued run starts by itself on the scheduler's next tick.

## Why

A cancelled dependency is never done, so a chain behind a failed prerequisite could only be freed by editing
the database; one install had six such chains. The store keeps no record of who made a dependency, so the flag
works for any task Close or Remove accepts, and the builder chooses.

An agent holding the skill token can release the dependents of its own failed prerequisite. That is
acceptable: the agent is the builder's delegate, the flag is explicit, and nothing is destroyed (the task keeps
its row, runs and branch; only the waiting links go). A released task may start without work it needed and fail;
its run says so.
