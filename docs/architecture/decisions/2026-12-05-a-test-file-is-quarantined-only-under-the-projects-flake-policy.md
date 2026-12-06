# A test file is quarantined only under the project's flake policy

- **Date:** 2026-12-05

## Decision

A project's `flakeQuarantineAfter` is null by default (never) or 2 to 20 flakes.

- With N set, a vitest test file is set aside in 10db's own checks (step, final, ship) once the daemon has
  counted at least N flakes for it and its "Fix flaky test file" task is open.
- A check that fails only in set-aside files passes with no rerun. Its evidence lists them in
  `detail.quarantined` and says "passed: only quarantined test files failed".
- A non-test failure, or a log 10db can't read, never qualifies.
- The file's own fix run, and any run in the fix task's follow-up chain, sees its test red: the fix would
  otherwise pass with its test failing. For a ship check, a file whose fix is any member's own is out for the
  whole batch.
- The quarantine ends when the fix task closes. Nothing else switches it off or on.
- A landing whose check passed under quarantine stays verified; `check.quarantined` shows why.

## Why

The count lives in the `flaky_test_files` table, not in the fix task's words.

One row per fix task 10db filed, written only by `fileFlakyTests`.
A task's title and description are never read for it: a lane can file a task with the same words, and that
would quarantine any file. A task with no row, including one filed before the table existed, quarantines
nothing.

Scope: Vitest on 10db's own checks only. PR CI is the repository's own and is untouched. Projects that test with other
runners get no rerun and no quarantine until a follow-up task covers them.
