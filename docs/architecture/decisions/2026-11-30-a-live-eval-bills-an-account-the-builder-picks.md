# A live eval bills an account the builder picks, with its cost shown and capped by 10db

- **Date:** 2026-11-30
- **Supersedes:** `decisions/2026-11-28-an-openrouter-eval-runs-on-a-key-minted-for-it.md`

## Decision

A live eval bills one of the builder's existing accounts, picked in Run's confirm from the accounts 10db already
has (not archived), defaulting to the project's own. 10db stores no new secret and mints no key: there is no
OpenRouter provisioning key, no per-eval key and no Keychain step. The eval keeps the key its `.env` already gives
it; the picked account is the one 10db reads spend from and the one the run's row names.

The confirm says plainly that evals call paid models and cost money, shows the estimate from the suite's last run
(or "No estimate yet"), and takes a spend cap: by default max($1, the estimate × 1.5 rounded up to the next $0.50),
and $1 with no estimate.

How spend is read depends on the account's kind, a pure table:

| Kind                            | Spend                                                                                             | Cap                                                                                                      |
| ------------------------------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| OpenRouter                      | Live: `GET /api/v1/key` usage on the account's key, minus its usage at the start, read every 15 s | 10db stops the eval when spend reaches the cap; a key limit set on openrouter.ai is shown in the confirm |
| Anthropic API key, Bedrock      | Reported: the cost in the eval's report once it ends                                              | Not enforced during the run; the confirm says so                                                         |
| Claude plan, ChatGPT/Codex plan | Unmeasured                                                                                        | None; the confirm says spend can't be measured on that account                                           |

An OpenRouter eval whose starting usage can't be read is refused (`spend_unreadable`) rather than run uncapped.
Automatic evals use the same account and cap, under the project's daily eval allowance. The design is
`~/Agents/notes/10db/specs/2026-11-28-10db-live-evals-design.md` §2 and §3.

## Why

The builder's call (2026-11-30): live evals charge the builder's own accounts, and the builder is an adult who is
told what an eval costs and helped to control it, not asked for a second kind of key and a terminal step. A
provisioning key was a new secret with more reach than any key the builder already holds, and the mint, disable,
settle and delete cycle added a recovery path per eval.

OpenRouter's `GET /api/v1/key` works with an ordinary key and returns its usage and any limit the builder set, so a
cap can be enforced by reading usage and stopping the eval, without minting anything. The cost is weaker bounds:
overshoot is one poll's worth of calls plus those in flight, and every call on a shared key counts as the eval's.
A leaked key is now the builder's key, so a key limit on openrouter.ai is what bounds a leak; the confirm shows it
when one is set. The other providers have no usage read on an ordinary key that 10db can poll, so they run with the
cost they report, or none, and say so; follow-up tasks close each gap.

Turned down: passing the picked account's key into the eval (the eval already has one; a later task), and refusing
to run on an account 10db can't measure (provider parity says the feature runs and says what it lacks).
