# Main reruns failed e2e jobs once

- **Date:** 2026-12-07
- **Amended by:** `decisions/2026-12-24-a-mac-check-no-runner-took-asks-again.md`, for a `desktop` job no runner took
- **Amended by:** `decisions/2026-12-24-main-reruns-any-failed-check-once-then-reports.md`, for which jobs rerun

## Decision

When a push to main fails its ci run in `gate-e2e` and in no other required job, ci runs the failed
jobs once more by itself. Its `rerun-e2e` job dispatches `ci-rerun.yml`, which waits for the run to
finish and reruns what failed. A green rerun turns the run's conclusion to success, so the app installs
that commit by the rule it already has. Pull requests and second attempts are never rerun.

## Why

The app installs only a commit with green CI, and one flaky WebKit test on main kept finished fixes
from installing, though the same tests had passed on the pull request.

## Rejected

A `workflow_run` trigger: it fires for every ci run, pull requests included, to act on a rare few.
`continue-on-error` or Playwright retries: they hide a failure on pull requests too. Rerunning from
`install-app.sh` or the daemon: every Mac running the app would write to the repository's CI.

## Cost

A real WebKit regression that fails only sometimes can get through main once. `ci-rerun.yml` holds
`actions: write`, with no checkout and no third-party action.
