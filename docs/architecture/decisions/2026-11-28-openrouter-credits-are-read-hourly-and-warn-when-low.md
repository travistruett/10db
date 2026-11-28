# The Decisions account's OpenRouter credit is read at most once an hour and warns when low

- **Date:** 2026-11-28
- **Amends:** `decisions/2026-11-21-decisions-run-on-any-api-account.md` (adds what is watched per account kind)

## Decision

- **OpenRouter** (`judge/credits-watch.ts`, `credits-read.ts`): one balance request at most every hour, kept across
  restarts (`lastCheckAt`, recorded before the request). The credits endpoint, `GET /api/v1/credits`
  (`total_credits - total_usage`), is asked first; OpenRouter serves it to a management key only. After a 403 the
  key's own endpoint, `GET /api/v1/key` (`limit_remaining`), is asked at the next check, so a check is never two
  requests. A key with no spend limit has no figure there, and Settings says so.
- **Low** is under `LOW_BALANCE_USD` ($5) or the last `LOW_BALANCE_DAYS` (3) days of the account's spend
  (`accountSpendUsd`), whichever is more. One Inbox card (`openrouter-credits`, a builder card owned as Money, so
  it is pushed once when it opens) says how much is left and how long it lasts at that pace. It closes itself when
  the balance is back above the line, or decisions move to another account; a card the builder answered is not
  raised again until the balance has recovered.
- **Anthropic API key and Bedrock** report no balance, so nothing is asked of them. The account says so in Settings,
  and the judge's outage card (`judge/outage.ts`: "has no credits", HTTP 402, "credit balance is too low") is what
  tells the builder it ran dry.
- A plan login (Claude, ChatGPT) powers no decisions and has no balance to read.
- `JudgeStatusDto.account.balance` (`AccountBalanceDto`) carries the figure, its source and when it was read, or the
  reason there is none; Settings › Accounts shows it for the Decisions account.
- The watch runs where the OpenRouter sync does (`opts.openRouterSync`, off with `TENDB_JUDGE=off` or
  `TENDB_BENCHMARKS=off`).

## Why

An empty account silently turns every decision into a rule fallback; an hour's lead is cheap, and one request an hour
costs nothing against OpenRouter's limits. Spend-relative thresholds keep a heavy user from being warned too late.
The threshold is a constant for now; making it a per-account setting is a follow-up.
