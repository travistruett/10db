# A session that fails before its first prompt waits and is not charged as a crash

- **Date:** 2026-11-30

## Decision

- An adapter marks an `ended` event `beforeFirstTurn` only when no prompt had been handed to the agent and the
  cause may pass by itself: Claude Code dying before the prompt, and Codex's unanswered reads, unanswered start
  calls and start-sequence RPC errors. A refusal (no lane sandbox, no `CODEX_HOME`, guard socket or hook checks,
  a billing refusal, an account refusal, a model refusal, a resume that fails) is never marked and keeps its path.
- Codex sets its `firstTurnSent` before `startTurn` is called, so a prompt that may have gone out is charged as a
  crash.
- A marked end requeues the run with its recovery attempts and next action as they were, and does not mark it
  self-started, so the daily ceiling is not charged. The session's exit reason is `crashed:unsent` or
  `refused:unsent`.
- The run's wait is derived from its own trailing `:unsent` sessions (`runner/start-wait.ts`): 1, 5, then every 15
  minutes after the last one ended. Nothing is stored beside the sessions, so a restart keeps it. The scheduler
  holds the run until then; the builder's Run Next skips the wait. A run never fails for this cause.
- The account has one card per project ("<account> can't start sessions: <cause>"), a status until a run has
  waited three times and an ask after (the status is withdrawn and the ask raised, and an ask is never made a
  status again). It names the provider's own fix and closes when a session on the account shows model output, or
  when no queued run on the account waits any more.
- A failed-run card opens with its cause (from `failure_kind`), offers only Retry for a run that never sent a
  prompt, and closes when its task has a newer run.

## Why

On 2026-11-29 a two-minute Codex `model/list` timeout (`account/read` unanswered, thrown by `failUnreadAccount`)
used six Ampsio runs' four tries in 68 seconds, before any prompt was sent, and left six failed cards with Ship
Anyway. Nothing had run, so a retry costs nothing; waiting is cheaper than failing and the one account card says
what the builder can fix. Known gap: Claude's `promptSent` flips after its account preflight, so an expired AWS
sign-in or a 5xx on the first API call is charged as before; widening the mark to it was left out so a prompt that
may have been sent is never treated as unsent. Pass pages drop the mark and are charged as before.
