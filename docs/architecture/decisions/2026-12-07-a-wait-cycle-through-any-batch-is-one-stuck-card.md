# A wait cycle through any batch is one Stuck card, which can take out the step that closes it

- **Date:** 2026-12-07
- **Amends:** `decisions/2026-12-07-a-prerequisite-that-waits-on-its-dependent-is-stuck.md` (the cycle check
  followed `task_deps` only, and ran only for a batch that had not shipped)

## Decision

`dependencyWaits` (`packages/db/src/store/tasks.ts`) looks for a cycle when a dependency waits for a batch to
ship, and when it waits for a separate copy to land. It walks what each task waits for:

- A task waits only while it is open and its latest run is absent, `QUEUED`, `HELD` or `PAUSED_LIMIT`. A run
  that is moving or over holds nothing up, whatever its task depends on.
- An open dependency is a step to that task.
- A finished dependency whose work sits in a batch that has not shipped or landed is a step to each unfinished
  member of that batch, so a cycle may run through any number of batches.

The tasks that wait for each other make one knot, reported once: `cycle` and `waitsForThis` are set on the
queued task with the lowest id among those in the knot that wait through a batch. The others show their
ordinary wait line and are not endless.

`cycle` names one step of the way back: the member of the awaited batch nearest the waiting task, the
dependency of it that leads there, and its run. The Stuck card, also when a batch's card stands in for its
runs', adds Drop Dependency (deletes that one edge) and Cancel Blocking Run (cancels that member's run).

The rule reads only the store, so it is the same on every kind of account.

## Why

- A review found cycles that raised no card: one through a separate copy that had not landed, and one through
  two batches, where no single batch's `task_deps` led back.
- It also found a card for no cycle: a member being verified, given a new dependency, finishes anyway, so its
  card appeared and then cleared by itself.
- The card offered to cancel only the waiting task, which did nothing wrong. The step that closes the cycle is
  the direct way out.
- A card on every waiter of a knot was turned down: it is one decision for the builder.
- The cost: a cycle with a running member is carded only once that run parks, and one whose batch waiters are
  all held or not started is carded only once one of them is queued.
