# CI tries each new Claude Code and Codex release on the live tests, and 10db holds back a release CI failed

- **Date:** 2026-12-08
- **Amends:** `decisions/2026-12-04-10db-updates-its-agent-clis-within-a-major-by-registry-checksum.md` (its
  statement that CI never runs the live test, and the checks a release passes before new sessions use it)

## Decision

- **A scheduled run.** `.github/workflows/agent-cli-check.yml` runs every 6 hours and on demand (with an optional
  release of each tool to try). On a `macos-15` runner it fetches npm's newest release of each tool, read from
  the same registry document the daemon polls (`scripts/agent-cli-check.ts latest`), checked against the
  registry's checksum like an adopted release (`ensureLiveAgent`), and runs that tool's live tests on it:
  `src/sessions/claude-adapter.live.test.ts` for Claude Code, `test/codex.live.test.ts` for Codex. macOS,
  because 10db runs only the `darwin-arm64` builds and the Codex rows use the macOS sandbox.
- **What it says.** Each failed test is an error annotation naming the release, and the job summary has one row
  per tool: the release, the result, the failed tests and the run. A failed release turns the check red.
- **The feed.** A publish job, the only one with `contents: write`, merges the run's verdicts into
  `verdicts.json` on the prerelease tag `agent-checks`
  (`https://github.com/travistruett/10db/releases/download/agent-checks/verdicts.json`):
  `{ version: 1, tools: { <tool>: { <release>: { ok, failed, run, at } } } }`, at most 50 failed test names per
  verdict and the 20 latest releases per tool. A later run of the same release replaces its verdict. The tag is
  outside the `v*` rulesets and the release workflow's trigger, and the prerelease is never marked latest. The
  publish job checks nothing out and runs no repository code.
- **The hold is a denylist.** The daemon reads the feed with each release poll (`environment/agent-checks.ts`).
  When CI failed npm's newest release, `decideUpdate` gets it as `held` and does not adopt it; the status shows
  it as set aside with the reason "CI's live test of <release> failed: <tests>", in Settings and the agent's
  Inbox card. A later passing run lifts the hold at the next poll, and so does the builder's Fetch It Again,
  until the daemon restarts. A release CI has not tried yet is adopted as before.
- **It fails open.** A feed that can't be fetched or parsed keeps the last one read, and with none read, nothing
  is held. The checks the 2026-12-04 decision names (checksum, `--version`, the account trial, the crash
  rollback) still guard every release.
- **A run that says nothing about the release publishes nothing.** No report, a report that can't be read, or
  no test run (a skipped file) is red with no verdict. A Claude row with no `ANTHROPIC_API_KEY` is a notice and
  no verdict.
- **Secrets.** The workflow's jobs read secrets only in the `agent-checks` environment (deploys from `main`),
  which `make github-settings` creates. The builder adds `ANTHROPIC_API_KEY` there, or as a repository secret.
  The key reaches only the Claude row's test step, and the test keeps it in memory, never in a Keychain or a log.
- **Provider parity.** Claude Code runs on an API key (`TENDB_LIVE_API_KEY=1`); a plan or Bedrock account runs
  the same binary, so one verdict covers every Claude account kind and the hold applies to each. Codex runs
  against the live test's stand-in Responses server and needs no key; a ChatGPT plan and an API key run the same
  binary. A real-model Codex row on `OPENAI_API_KEY` and a Bedrock Claude row are follow-ups.

## Why

The builder wanted a broken release caught by CI rather than by their lanes. The checks before adoption prove a
release installs, runs and reads an account; only the live tests prove 10db's flags, parsing and sandbox still
work on it, and until now a person ran them by hand, on a pin bump only.

Turned down:

- **An allowlist: adopt only what CI passed.** It would make every adoption wait on a GitHub fetch and on CI's
  schedule, and a private repository or a missing key would stop updates altogether. The denylist leaves a
  window of up to 6 hours in which an untested release can be adopted; the existing checks guard it.
- **Rolling back an adopted release CI later fails.** A follow-up; the crash rollback covers a release that
  can't run sessions.
- **A Linux runner.** Cheaper, but it runs neither the `darwin-arm64` build nor the macOS sandbox. The cost is
  two macOS jobs of up to 30 minutes every 6 hours, plus a few cents of the API key per Claude run; the cron can
  widen if that is too much.
- **Serving the feed from 10db.app.** A release asset needs no new service; if the repository is private the
  daemon can't read it and fails open, and moving the feed is a follow-up.
