# A CI fix waiting for tomorrow still owns its checks

- **Date:** 2026-12-14
- **Amends:** `decisions/2026-12-13-the-checks-card-asks-only-about-checks-nothing-is-correcting.md`

## Decision

A CI fix made for this very head still owns its recorded checks while its run is queued only behind the
project's daily ceiling: the run is one 10db started itself, and nothing else holds it (its account is
not paused, and no claim it waits for is held by a run that isn't at work). The checks card does not ask
about those checks. Every other failing check is asked about as before.

The `checks-being-fixed` notice then says the fix is waiting for tomorrow, never that 10db is fixing it,
and carries the checks' links in its line as well as its body, because the CLI prints only the line. The
line takes only whole links: those that don't fit its length limit are counted and left to the pull
request. The body lists every one. The watch recomputes it each round: it says the fix is running once the run can start (a new day, or Carry On
Today), and the card asks once the fix stops.

This is for the direct fix of the pull request's own head. A wait on another pull request's fix treats a
run behind the ceiling as not at work, and so does a queued run the builder started. The ceiling's own
card, the scheduler and the allowance are unchanged. It is the same on every provider.

## Why

A project can reach its daily allowance between a failed rerun and the automatic fix. The ceiling's card
explained the hold, and a second card told the builder to fix and push the very branch 10db would resume:
two asks about one hold, and two writers on one branch if followed.

The watch is told of the ceiling apart from the other holds, rather than as one "can't start" answer, so
it can tell a wait that ends by itself from a stop without reading any text.
