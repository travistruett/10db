# CI's two end-to-end jobs each run a fixed group of spec files

- **Date:** 2026-12-14
- **Amends:** decisions/2026-11-13-e2e-runs-in-two-shards.md (the jobs no longer pass `--shard`)

## Decision

`gate-e2e-1` and `gate-e2e-2` keep their names and stay required. Instead of `GATE_E2E_ARGS=--shard=<n>/2`, the
workflow sets `E2E_FILE_GROUP` to `first` or `rest`, and `apps/desktop/e2e/playwright.config.ts` selects the spec
files. The first group is the list in `apps/desktop/e2e/file-groups.ts`: `first-run`, `inbox-activity`, `inbox-phone`, `inbox`,
`network-hosts`, `process-per-rigor`, `project-trust`, `sessions`, `stakeholder-questions` and `window-csp`. The second is every other spec, a new one
included, because it ignores exactly the pattern the first matches. With the variable unset, every spec runs, as
on a Mac and by hand; any other value fails the run. `--shard` is never combined with a group.

## Why

A change that otherwise passed stalled when the second job ran out of time. Playwright's `--shard` splits by test
count, which left the second job slower on 10 of 11 complete CI pairs. Moving these files is modelled to take a
median 112 s off the longer run, with one of the 11 pairs losing 55 s. That is a projection from earlier runs, not
a measurement of this split.

Turned down:

- A third job. It adds a container start and a required check, so a ruleset change.
- A longer deadline or more workers. The split is what is uneven.
