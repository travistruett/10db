# A base branch is red only when a check failed there; cancelled and still running are not red

- **Date:** 2026-12-07
- **Amends:** `2026-11-24-a-red-base-is-one-fix-not-a-fix-per-pull-request.md`

## Decision

- A check on a base branch is green, failing, cancelled or being checked (`github/base-checks.ts`), judged
  from the newest of the branch's latest five commits that says something of it. 10db reads those commits'
  check runs and the branch's Actions workflow runs.
- A cancelled workflow run that a newer commit's run of the same workflow and event replaced says nothing,
  its failed jobs included.
- A cancelled run that nothing replaced reads cancelled, not failing, including a job that failed inside it.
- While a newer run is queued or running, a check whose last finished result is not green, or has none among
  those commits, is being checked. Over a green result it stays green until the run finishes.
- A pull request failing a check that is not green on its base in any of these three ways waits, under the
  same one hour bound, and no CI fix starts for it.
- The base's card says "is red" only when a check failed. With cancelled checks and no failure it says they
  were cancelled. Checks that are only running raise no card, and a card already open then says the base is
  being checked.

## Why

A base whose workflow cancels the run in progress when a commit lands read as red while the newer run was
still queued, with no check failed. The failure read there was a job inside the cancelled run.

Check runs alone cannot tell this: a run queued behind another has no check run yet, hence the workflow runs.
The check suites API was turned down because an app that never runs leaves its suite queued forever.

Green until a newer run finishes, because a busy base always has a run going: holding every failing pull
request for it would delay the fixes that are the pull request's own.

The cost: a check a person cancelled on the base holds the pull requests failing it for up to an hour, and a
job that truly failed in a run someone then cancelled reads as cancelled.
