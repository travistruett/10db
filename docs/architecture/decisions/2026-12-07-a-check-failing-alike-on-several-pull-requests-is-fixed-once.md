# A check that fails alike on several pull requests is fixed once

- **Date:** 2026-12-07
- **Amends:** `2026-11-24-a-red-base-is-one-fix-not-a-fix-per-pull-request.md`

## Decision

- **One cause, one fix.** A failing required check has a cause: a fingerprint of its own log and those of the
  jobs that failed behind it, with the times, ids and paths of a run taken out, and with what every run prints
  (step echoes, warnings, progress, passing tests and summaries) ignored (`delivery/ci-failure-cause.ts`). The
  first pull request into a base branch to start a CI fix for a cause leads it. Another pull request of that project and branch failing
  the same check for the same cause starts no fix for it and waits (`delivery/shared-ci-fix.ts`). A log that
  was not read leaves the cause unknown, and the pull request fixes the failure itself.
- **The waiter takes the fix from the base.** Once the lead merges, 10db merges the base into a waiting pull
  request that lands itself. A pull request the builder merges has its failed jobs run again, which does not
  take the new base: the builder uses Update branch.
- **A wait ends.** It is given up when the lead closes or stops fixing, after three hours, when the head
  already holds the merged fix, or when the head with the base still fails. A pull request never waits again
  on a lead it gave up on, and never on one that waits on it. While it waits, a failing check with no log does
  not stop its fixing.
- **A base still red after the hour gets one fix task.** This replaces "the failure is then the pull
  request's own": 10db files one task that lands on that base, starts it, and every pull request failing
  those checks goes on waiting for it, for at most three hours (`delivery/base-ci-fix.ts`). That fix's own
  pull request never waits on the base. A check no live fix of the base answers for is each pull request's
  own again.
- **The Inbox names who waits.** The red-base card lists the waiting pull requests. One card per repository
  and base branch lists each shared fix and the pull requests that wait on it.

The behaviour is the daemon's and reads only GitHub's logs, so it is the same on every account.

## Why

A new advisory failed `cargo-deny` on three open pull requests, and three lanes each made the same
dependency bump, with three more CI runs. The base had not run since the advisory appeared, so sorting by the
base's checks could not see it: the logs are what the three had in common.

The shared fix stays on the lead's branch rather than moving to a pull request of its own: the lead needs the
fix to merge anyway, and a second pull request would be one more run and one more merge. The cost is that the
others get it only when the lead merges, which the three-hour bound covers.

Matching on the check's name alone was turned down: one test job fails for many unrelated reasons, and a
waiter would sit out the bound for a fix that cannot help it.
