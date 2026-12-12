# The test report splits pass tests into setup and behaviour when their fixture changes

- **Date:** 2026-12-11
- **Amends:** `2026-11-06-pull-requests-report-their-test-cost.md`

## Decision

A test in `apps/daemon/src/pass` marks the parts that only arrange it: **world** (the repository, its files and
rows), **open** (opening the pass and cutting its copy), **turns** (the turns it starts from) and **close**
(teardown). The timing reporter records each file's summed test seconds and those four parts beside its count and
seconds.

A pull request that changes `apps/daemon/test/pass-world.ts` gets a second table in its test report: every pass
test file's count and seconds on `main` and on the pull request, the four parts, and what is left, which is the
behaviour under test. The table comes from CI's own shards and blocks nothing.

## Why

The pass tests drive real git across worktrees, which stays real, so making them faster starts with knowing which
of their seconds only arrange a test. A measurement made on a developer's Mac is not CI's, and the same code's
total moved by over a third between two runs there.

The table is limited to the fixture's pull requests because it is 22 rows that matter only to someone changing
what those files share. Marking is by hand, in the helpers that arrange: a turn written out inside a test counts as
behaviour. Turned down: counting git processes per phase, which needs a wrapper around every spawn.
