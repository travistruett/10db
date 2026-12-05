# An account read that fails never charges or fails a run

- **Date:** 2026-12-05
- **Amends:** `2026-10-30-a-slow-start-is-not-a-signed-out-account.md` (a slow start no longer pauses the account
  as `StartTimeout`) and `2026-11-30-a-start-that-sent-no-prompt-waits-and-is-not-charged.md` (the account reads now
  always wait).

## Decision

- Every account read that fails before the prompt ends the session as a transient start failure
  (`beforeFirstTurn`): the run waits 1, 5, then every 15 minutes and is never charged or failed.
  - Codex: an `AccountUnread` is always transient, a client error (the app server exited, or its answer failed the
    schema) included.
  - Claude: the last start that sees no account ends the same way, on a plan and on a Bedrock or API-key account.
    The `explore` profile keeps its billing refusal: it is not a run.
- Only a definitive sign-out (`claude auth status` or the Codex login check saying signed out) pauses the account.
  `missingAccountRefusal` returns a refusal only for that. `AccountProblem.StartTimeout` stays in contracts for
  cards already stored, and nothing raises it.

## Why

A slow or failing read says nothing about the account. Six runs failed on 11-29 because a client-error read
was charged as a crash and a Claude plan's silent starts paused the whole account on one session.

## Cost

A broken account waits instead of failing. An account breaker that probes the account after repeated failed starts is what notices it,
pauses it and posts the notice; until it lands the per-project start-failed card still turns into the builder's
ask after three waits.
