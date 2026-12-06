# An account that keeps failing to start is paused until its probe passes

- **Date:** 2026-12-05
- **Amends:** decision 109 (`decisions.md`: an unanswered `accountInfo()` is no longer a refusal) and
  `2026-12-05-an-account-read-that-fails-never-charges-or-fails-a-run.md` (the breaker it waited for lands here).

## Decision

- `accounts/outage-breaker.ts` counts the account's consecutive sessions that ended `crashed:unsent` (across
  runs, chats included) since its last good probe or the builder's Resume. At 3, and 30 minutes after any probe
  that passed, it probes the account itself: the preparer's probe (`startGate`, `probeAccount`, `checkAccount`).
- Two bad probes, a minute apart, pause the account as `AccountPauseReason.Outage`, withdraw its start-failed
  cards and post one notice. Queued work waits and shows "unreachable". The pause is probed again at 1, 2 and 5
  minutes, then every 5, and lifted by the first good probe, with a second notice.
- A probe is inconclusive, and changes nothing, when the load guard holds new work or the adapter's CLI is
  unavailable (`AgentUnavailableError`). A probe that answers with a refusal raises a `Refused` pause with its card
  instead. A single failed read never pauses.
- After two hours down, a bad probe asks the builder through the start-failed card, once per project with work.
  The breaker's holding the account keeps `closeIdleStartCards` from withdrawing that ask.
- Resume in Settings lifts the pause and probes once; a bad result does not pause the account again. Only three
  new unsent starts do.
- A usage limit, cap or refusal replaces an outage pause; the breaker forgets it and counts again when the pause
  ends. A restart probes a stored outage pause at once.
- A Codex usage read that names no workspace is an unread, transient start, not an identity refusal: the probe makes
  the same read and decides.

## Why

A failing Claude start takes about four minutes, so no short window sees three failures, and Mac load can fake an
outage. Counting consecutive unsent starts, a second probe and a cooldown keep that from pausing the account.

## Cost

Expired AWS credentials or a revoked key fail only after the prompt, so the probe cannot see them. Those stay
charged crashes.
