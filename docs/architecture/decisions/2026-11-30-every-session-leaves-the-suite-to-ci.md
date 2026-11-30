# Every session leaves the test suite to CI, not only a coordinated build

- **Date:** 2026-11-30
- **Amends:** decisions/2026-11-13-ci-is-the-gate-before-a-merge.md (`make check-changed` is no longer asked for
  before a push)

## Decision

Before a push, a contributor, a person or an agent, runs the tests that relate to the change
(`pnpm exec vitest related <files>`), typecheck and lint of what changed, and `make precheck`, then pushes a
draft pull request and relies on CI for the suite. This was already the rule inside a coordinated build;
now it holds for every session. `make check-changed` and `make gate` stay as they are and may be run, for
example to prove one of the macOS-only checks the 2026-11-13 decision names, but neither is asked for. The
pull request template's checklist asks for the related tests, `make precheck` and green CI.

## Why

`make check-changed` checks the packages a diff touches and every package that depends on them, whole. A
change in `packages/contracts`, `packages/db` or the daemon reaches most of the suite: 18-49 minutes on the
shared 10-core Mac, against 7-13 in CI's six shards, and it finds nothing CI would not. On 2026-11-30 one
session ran it in three hand-made worktrees at once, following the old rule; with Ampsio's gate the Mac's load
average stayed between 57 and 79 for an hour, and 10db's load guard (overloaded above four times the cores)
held all nine queued lanes, 10db's and Ampsio's, until the runs were stopped. The coordinated-build exception
already existed for the same reason; a hand session's broad diff costs the same.

The related tests still catch most failures within a minute or two, and `make precheck` catches format, lint,
type and drift failures before the push, so CI is rarely the first to see a mistake that was cheap to find.

Turned down:

- Making `make check-changed` run only related tests. It is also the command that proves the macOS-only checks
  and a change's dependents when someone wants that; narrowing it would leave no command for the whole proof.
- Limiting how many check-changed runs may run at once. The runs repeat CI either way; one at a time still
  holds a lane for twenty minutes or more.
