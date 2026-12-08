# The e2e shards split spec files by the seconds each takes

- **Date:** 2026-12-08
- **Amends:** decisions/2026-11-13-e2e-runs-in-two-shards.md

## Decision

`gate-e2e-1` and `gate-e2e-2` run the spec files `scripts/e2e-shard.mjs <n>/2` prints, not Playwright's
`--shard=<n>/2`. The script assigns files largest-first to the lighter shard by a table of seconds per file,
with `first-run.spec.ts` pinned first in shard 1. A file without a weight counts as 30 s and is still placed, so
no spec is dropped. The job names, and so the ruleset, are unchanged.

## Why

`--shard` splits by test count. Shard 1 held 24 short tests (5.4 min) and shard 2 21 tests with the long
`sessions` and `workbench` flows (8.3 to 12.4 min on main), so the slower shard was the critical path of every pull
request. By file seconds the two sums are 620 and 623 s. The table is a steer only: a stale weight makes the split
a little uneven and cannot leave a file out.
