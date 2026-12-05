# A test file that flakes again has its fix started

- **Date:** 2026-12-04
- **Amends:** decisions/2026-11-03-a-check-that-fails-only-in-flaky-tests-is-rerun-once.md

## Decision

- A file's first flake files its Icebox task, as before.
- A later flake of the file, while that task is open and in the Icebox, moves it out of the Icebox and starts it as the
  Board's Start does (`startOnItsOwn` in `apps/daemon/src/daemon/start.ts`), so the lane limits and holds are the
  ordinary ones. A task anywhere else only gets the flake added: it is where the builder or an earlier flake put it. A
  board with no columns has no Icebox, so nothing moves.
- The daily ceiling applies: 10db filed and started the task by itself, so its run is `selfStarted`, counted in
  `selfStartedToday`, and left Queued at the ceiling with the Money card
  (`decisions/2026-11-28-10dbs-own-work-has-a-daily-ceiling.md`,
  `decisions/2026-12-01-the-daily-ceiling-counts-only-runs-10db-started-by-itself.md`). The start passes
  `selfStarted` through `services.startTask` or `startBatch` to the batch starter, which holds the mark in memory
  until the task's run is written (for a join of an open batch, after the join's checks) and forgets it when that start
  is refused. A copy moved to Your folder keeps its run's mark. The builder's or an agent's own start of the same task
  is never marked.
- One check is one flake of a file, however many of its tests failed. The task's description heads each later one with
  the count so far, and names the task whose check flaked.
- A shipping gate's flake queues the start behind the ship's own job, since nothing starts in Your folder while its
  batch is shipping.
- A start that is refused, or that a daemon stop cuts off, leaves the task planned on the Board and logs why. It is not
  tried again by itself.
- It is daemon logic, so it is the same on every provider.

## Why

On 2026-12-04 `Fix flaky test file src/git-guard.test.ts` sat in the Icebox while the file went on flaking, until it
was moved and started by hand. One flake may be the Mac's load; a second says the test needs fixing.

Turned down:

- **Starting on the first flake.** Most checks that flake do so once, under load, and each start spends a lane.
- **A stored queue of starts to retry.** It needs a table for a refusal that leaves the task in plain sight on the
  Board.
