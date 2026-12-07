# The second opinion tries a rate limit, a server error or a dropped connection again, up to three tries

- **Date:** 2026-12-06
- **Amends:** `decisions/2026-11-25-an-unattended-judge-call-waits-longer-and-retries-once.md`

## Decision

- An error that may clear on its own is transient (`JudgeTransientError`, `judge/transient.ts`): HTTP 408, 429 or
  5xx from OpenRouter, Anthropic's API or Bedrock, or a connection that dropped before an answer. Any other error,
  a missing key and a stopped call are tried again by nothing, as before.
- The second opinion tries a transient error again as it tries a timeout. It waits first: the provider's Retry-After when it sends one, up to 10 s (a longer one ends the
  tries), else 1 s, doubled each try. The wait is on the injected clock, and a cancel or a shutdown ends it.
- The second opinion on limits makes up to 3 tries (`SECOND_OPINION_ATTEMPTS`), all within the 20 s it had for its
  one try (`SECOND_OPINION_TIMEOUT_MS`, now a deadline the tries share; a try is not started with under 1 s left).
  A slow model still gets its 20 s; a quick 429 gets two more asks.
- A second opinion that still fails after its tries skips the call as a limit with no name, as before. It stops the
  session asking the second opinion for a minute (`secondDown`) only after a timeout or an error that won't clear
  alone; a rate limit or a server error that outlasted its tries leaves the next unclear call to ask again.
- The same on every account decisions run on: OpenRouter, an Anthropic API key and Bedrock raise the same transient
  error, and the tries depend on who waits, never on the provider. A lane on Claude through 10db's judge and a
  Codex lane meet the same second opinion; a Claude lane on auto mode has none.

- A lane's first judge call keeps its tries as they were: a timeout once more, an error not at all. A first judge
  that fails falls to the rules at once, as the lane's tests and the outage watch expect; only the second opinion,
  which nothing else backs, waits out a rate limit.

## Why

- On 2026-12-06 an Ampsio Codex lane in a pull-request copy ran `make test-frontend-e2e`. The first judge read
  Reading Secrets at 48%, unclear. The second opinion had allowed the same target earlier in the run; this time
  OpenRouter answered HTTP 429 ("Provider returned error"), the one try failed, the call was skipped, and the
  failure set `secondDown`, so every unclear call in that session for the next minute would have been skipped
  without asking. A rate limit says "ask again shortly", not "this call crosses a limit".
- Turned down:
  - **A fallback second-opinion model.** Decisions name one model each, and there is no setting for a second one,
    so none is configured anywhere to fall back to. Adding one is a setting the builder would see in Settings ›
    Decisions; the retries cover the transient failures seen so far. It becomes a task if rate limits outlast the
    tries.
  - **Running a doubted call because it is in a separate copy.** A copy owns its databases and stack, which bounds
    Destroying Data, and the judge already reads the copy's lines for that. It bounds none of the other three
    limits: a copy holds the same `.env` files and keys (Reading Secrets), reaches the same hosts (Sending Data
    Out) and the same live systems (Writing to Anything Live).
    `decisions/2026-11-12-10db-trusts-the-developer-and-contains-the-agent.md` lets unattended work run what the
    judge clears and skip what crosses a limit; a doubt the judge couldn't settle is not cleared, and a copy does
    not settle it. Tonight's doubt was Reading Secrets. A doubted call is skipped, and since
    `decisions/2026-12-06-a-run-never-waits-on-the-builder-for-the-judges-doubt.md` the run finishes without it.
  - **Waiting longer than 20 s.** The lane's tool call waits on the second opinion; three tries inside the same
    20 s cost a quick failure nothing more than it cost before.
