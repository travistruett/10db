# The test report shows e2e seconds per spec

- **Date:** 2026-12-18
- **Amends:** `decisions/2026-11-06-pull-requests-report-their-test-cost.md`

## Decision

The pull request's test report gains a table of e2e seconds per spec file: this pull request, `main`, the change, then
a total. It is information only. It never fails a job, and with no e2e report the section is left out.

On CI, `apps/desktop/e2e/playwright.config.ts` adds Playwright's json reporter beside `list`, writing
`apps/desktop/playwright-report/e2e-timings.json`. Each `gate-e2e` job uploads it as `e2e-timings-<shard>` on every
run that isn't cancelled, passed or failed. `test-report` needs `gate-e2e` and downloads both. Every attempt of a test
counts, because a retry is runner time too.

The baseline is the newest run on `main`, an ancestor of the pull request's base, that holds as many `e2e-timings-`
artifacts as this run. Without one the `main` and change columns show no number.

## Why

E2e seconds had no number on a pull request, and they tripled in five weeks. One run swings with the runner: the same
tests measured 1.6x slower on a slow runner. A budget would fail on that noise, so the table says so and blocks
nothing, as the unit part of the report does.

`test-report` now waits for `gate-e2e`, so the comment lands when the slower of the two finishes.

Turned down:

- A failing threshold, for the noise above.
- The `test-timings-` artifact prefix: `readTimings` and the shard-weight scripts glob it and cannot parse
  Playwright's shape.
