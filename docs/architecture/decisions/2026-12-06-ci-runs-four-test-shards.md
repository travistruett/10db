# CI runs four unit-test shards, not six

- **Date:** 2026-12-06
- **Amends:** decisions/2026-11-06-test-shards-split-by-seconds.md

## Decision

`gate-test` in `.github/workflows/ci.yml` runs four shards (`--shard=<n>/4`). The ruleset requires
`gate-test-1` to `gate-test-4`. The shard weights are per file, so they stay as they are.

## Why

Each shard job spends about 40 s on setup and Vitest start-up that no test uses. On main runs
47677246633, 47629021461 and 47624563328 the six shards ended 304 to 410 s after the run started and
the e2e shards 448 to 744 s, so the unit tests are never the last job. Four shards make the slowest
shard about 80 s longer, still ahead of e2e, and save about 1.3 runner-minutes a run. If e2e gets
fast enough to end within about 90 s of the unit tests, count the shards again.
