# A job GitHub refuses over billing is a job that waits

- **Date:** 2026-12-22

## Decision

GitHub ends a job it will not start over a failed payment or a spending limit as `failure`, with no runner, no step and
an annotation that says so. The pull request watch turns such a job from failing to pending as soon as it has read it,
so nothing after that can start a fix, count a flake, raise a failed-check card or push the pull request forward for it.

- **A base** leaves the refused check out: nothing is known of it there, so no base is red for it and no pull request's
  own failure waits on it. 10db reruns nothing on a base.
- **The rerun.** Each refused run is asked to run again when it is first seen, then every 30 minutes. One GitHub will not
  rerun is named on the card for the builder to press.
- **One card per GitHub owner**, across projects, says that a payment failed or a limit is reached, which pull requests
  wait, and offers Try Now. It closes itself once none waits. Dismissed, it stays away until then.
- A job that can't be read counts as an ordinary failure for that round. A check that really failed is fixed as ever.

## Why

- On 21 December GitHub stopped starting Ampsio's test jobs over billing. It was the one thing in that project's way, only
  the builder could clear it, and no card said so.
- 10db would have read each refused job as code that failed: a rerun, then a fix with nothing to fix, then a card for each
  pull request, all from one payment.
- Turned down: probing with one pull request before the rest, which adds an order and shared state to save a few calls;
  and holding all of 10db's work on that owner, since local work and reviews need no GitHub runner.
