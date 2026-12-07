# The second opinion backs off a rate-limited provider for every session, and a blocked report reads its whole step

- **Date:** 2026-12-07
- **Amends:** `decisions/2026-12-06-the-second-opinion-tries-a-rate-limit-again.md`,
  `decisions/2026-12-06-a-doubt-a-lane-needed-still-raises-its-card.md`

## Decision

The second opinion on limits:

- When a call's tries end in a transient error (the tries or the 20 s ran out, or the provider asked for more than
  10 s), that account and model are left alone: for the provider's Retry-After, held between 1 s and 60 s, else for
  60 s (`judge/backoff.ts`). One backoff serves every session of the daemon. It is kept in memory, so a restart asks
  again.
- Inside the window no request is made. The call is skipped as a limit with no name, and the session is not marked
  `secondDown`. After the window one call asks once, as a probe: an answer or an error that won't clear alone ends
  the backoff, and a transient error starts a new window.
- A call waiting to try again gives up when another call has opened the window. Requests already in flight finish.
- Transient means HTTP 408, 429, 500, 502, 503 or 504, or a connection that dropped before the answer was read, the
  body included. Other 5xx are not, Anthropic's 529 among them. A request that can't be sent at all (a bad header or
  URL) is not.
- A Bedrock call with these tries is sent once per try (`maxAttempts: 1`), so its SDK adds no requests of its own.
- A cancel or a shutdown between tries is `stopped`, not a failure: no skip is recorded, no notice is raised and no
  window opens.

Per account:

- OpenRouter, an Anthropic API key and Bedrock behave the same, except that Bedrock's Retry-After is not read, so its
  window is 60 s.
- **A Claude or ChatGPT plan login runs no second opinion**, so it has no tries and no backoff: a plan login answers
  no limits decision, and the rules decide.

Skipped calls:

- A finished task keeps a card for doubted calls its lane needed only when the card lists a call Run these now can
  run. One whose calls can't be run (too long to show whole, say) leaves them in the task's drawer. A card listing
  settings files the task wrote stays, as before.
- `report_blocked` weighs the skips of every session of the current step, less those an earlier card listed or the
  builder approved. A question with no assumed option counts from the step's first session too, for `report_blocked`
  and for the hold at the turn's end alike.

## Why

- Under a lasting rate limit every unclear call made three requests, and up to nine on Bedrock, each adding to the
  limit it was waiting out.
- A card that offers nothing to do on a finished task stayed open for good.
- A step that handed off lost what its earlier session had skipped: the lane was told nothing was skipped.
- Turned down:
  - **Closing the window on any non-transient failure.** A request sent before the window could time out afterwards
    and start the asking again inside the provider's Retry-After. Only the probe or an answer closes it.
  - **Retrying 529, and reading Bedrock's Retry-After.** Neither has been seen to matter; the rules and the 60 s
    window cover both.
  - **A fallback second-opinion model.** As before: there is no setting for one.
