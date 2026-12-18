# WebKit e2e runs on main on macOS

- **Date:** 2026-12-03
- **Amends:** decisions/2026-11-13-ci-is-the-gate-before-a-merge.md, its bullet that accepts e2e in WebKit running only in `make gate`
- **Superseded by:** `decisions/2026-12-07-webkit-e2e-no-longer-runs-on-macos-runners.md`

## Decision

`.github/workflows/e2e-macos.yml` runs the desktop e2e specs in Playwright's WebKit on a `macos-15` runner after
every push to `main`, and on demand (`workflow_dispatch`). It runs two shards like the Linux `gate-e2e` jobs
(`GATE_STEPS=e2e`, `GATE_E2E_ARGS=--shard=n/2` through `scripts/gate.sh`), with a 30 minute limit per shard, and
installs WebKit and Chromium itself because `inbox.spec.ts` also launches Chromium.

It is a workflow of its own, not a job in `ci.yml`, and has no `pull_request` trigger, so no pull request runs it
and no ruleset requires it. Its jobs are named `webkit-e2e-n`, which no required check shares. A failure is not
softened (no `continue-on-error`); the existing hourly report in `.github/workflows/main-failures.yml` reads the
latest finished `main` run of every workflow except pull-request runs, so a red run reaches the "Workflows are
failing on main" issue with no change there (`decisions/2026-11-04-release-notes-restore-and-main-failures.md`).
`tests/repo/src/ci.test.ts` pins the triggers, the runner, the shard count and that no check name is shared with a
required one.

## Why

Playwright's WebKit in the Linux image is not the macOS WKWebView the app ships in, and after the earlier decision
a WebKit-only failure showed only when the builder ran the app. macOS minutes are free on a public repository, and
a run after the merge leaves pull requests unblocked while attributing a failure to one commit.

Turned down:

- A nightly schedule: a failure arrives a day late, with a day's commits to blame.
- A non-required job in `ci.yml`: it would run on every pull request and leave a red check to ignore.
- A `workflow_run` trigger: zizmor flags it.
- Gating the run by `desktop-scope`: the task asks for each push to `main`.

Limit: it reports after the merge, not before, so a macOS-only break can reach `main` and is fixed forward. The
first runs may expose macOS-only failures; each is filed as a follow-up task, not hidden.
