# CI retries an e2e test once and the report lists what needed it

- **Date:** 2026-12-18
- **Amends:** `decisions/2026-12-07-main-reruns-failed-e2e-once.md`

## Decision

`apps/desktop/e2e/playwright.config.ts` sets `retries` to 1 when `CI` is set and to 0 otherwise. A failed e2e test runs
once more on a fresh worker, which starts its own daemon from the templates. No timeout changes.

The pull request's test report gains a section, Passed only on retry. It reads Playwright's json report
(`e2e-timings-<shard>`, which `gate-e2e` already uploads) and lists each test the report marks `flaky`, meaning it
failed and then passed, with its spec file and the first line of its first error. With none it says none.
It is information only and blocks nothing.

A retry keeps the pull request moving. Every test listed under Passed only on retry is still fixed at its cause:
it is not skipped, and its timeout is not raised.

The section for a report with one flaky test, and for a report with none:

```
### Passed only on retry

- `b.spec.ts` › opens the card: `Error: expect(locator).toBeVisible()`

### Passed only on retry

None.
```

## Why

A flake cost a whole job's rerun, 10 to 25 minutes, and sometimes a CI fix session first
(`decisions/2026-11-25-a-failed-required-check-is-rerun-once-before-a-fix.md`). A retry costs the failed test again.
The rule against retries existed because specs shared one daemon and left state for each other, so a retry could pass
for the wrong reason or fail on what its first attempt left behind. Each spec file now has its own daemon, and a failed
test discards its worker, so a retry starts clean.

The list is what keeps the retry from hiding flakes: a flaky test is named in the pull request instead of found by
reading logs. The reruns of a failed job (`decisions/2026-11-25-a-failed-required-check-is-rerun-once-before-a-fix.md`,
`decisions/2026-12-07-main-reruns-failed-e2e-once.md`) stay for failures a test retry cannot clear.

Turned down:

- Retries on a developer's Mac: a local failure should show at once.
- More than one retry: a test that fails twice is a real failure far more often than a flake.
- A timeout raised to make a retry pass: it hides the slow step and adds seconds to every run.

## Cost

A real regression that fails only sometimes can pass a pull request on its retry. The section names it, and it is
fixed at its cause.
