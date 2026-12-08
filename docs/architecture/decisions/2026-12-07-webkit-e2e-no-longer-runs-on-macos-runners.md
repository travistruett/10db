# WebKit e2e no longer runs on macOS runners

- **Date:** 2026-12-07
- **Supersedes:** decisions/2026-12-03-webkit-e2e-runs-on-main-on-macos.md

## Decision

`.github/workflows/e2e-macos.yml` is removed. No workflow runs the desktop e2e specs on a macOS runner. The
specs still run in Playwright's WebKit on Linux in the required `gate-e2e` jobs, on every pull request and every
push to `main`. macOS's own WebKit is checked on a Mac, by the e2e step of the gate
(`GATE_STEPS=e2e bash scripts/gate.sh`), when a change is likely to behave differently there.

A flow, or a kind of run, that can't be made reliable at a reasonable cost is removed instead of patched again;
the pull request says what it guarded and what still covers that.

## Why

The workflow was red on 58 of its 157 runs between 4 and 8 December, 17 of the last 28, with a different test
most times. Three things made it so, and only the first can be fixed in code:

- Races in the app and the specs that a slow runner widens. Three rounds of fixes removed some each time, and
  feature work added others: the failures spread over 13 tests and dozens of different lines.
- The runner. A `macos-15` runner has three cores for two Playwright workers, each with its own daemon, UI
  server and browser. The daemon's reads took 1 to 9 seconds in the failing runs, and discarding a pass took
  more than the 20 seconds a spec waits, so any wait in the flows could be the one that ran out.
- Capacity. In 10 of the red runs GitHub never gave a job a runner ("The job was not acquired by Runner of type
  hosted even after multiple attempts"). The same shortage cancelled `release-dry-run` five times and ci's
  `desktop` job twice on 7 December, and a commit installs only once `release-dry-run` has passed. Each push to
  `main` took two macOS runners for about 15 minutes for this workflow.

A check that is red four times in ten says nothing when it is red. It blocked no merge, but it kept the
"Workflows are failing on main" issue open, and every red run cost someone a look.

What is lost: a break that shows only in macOS's WebKit, or only on a slow machine, now reaches `main` unseen
until the e2e step is run on a Mac or the builder uses the app. The workflow found real races this way, in the
app as well as in the specs.

Turned down:

- A nightly run: it would be red about as often, a day late, and one runner short as often.
- One Playwright worker on four runners: it halves the load on each runner and doubles the runners asked for,
  when runners are what GitHub is short of.
- Retries or longer waits: they hide a race on Linux too.
