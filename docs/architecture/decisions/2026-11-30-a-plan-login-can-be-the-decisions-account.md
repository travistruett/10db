# A Claude or ChatGPT plan login can be the Decisions account, answering in a short session

- **Date:** 2026-11-30
- **Amends:** `decisions/2026-11-21-decisions-run-on-any-api-account.md` (a plan login can't be the Decisions
  account) and `decisions/2026-11-27-the-judge-asks-a-plan-only-project-in-a-one-shot-session.md` (sizing and triage
  never reach a plan-only project's session)

## Decision

- `JudgeConfig.accountId` may name a Claude or ChatGPT plan login as well as an OpenRouter, Anthropic API key or
  Bedrock account (`runsDecisions`, `decidesInSession` in `@10db/contracts`). `powersDecisions` still means "has an
  API" and is unchanged, so the credential reader, the credits watch and the benchmarks sync never treat a plan as a
  key.
- With a plan Decisions account, every decision except `crosses_limit`, `crosses_limit_second` and `ownership_test`
  is asked in a one-shot, tool-less session on that login (`JudgeDeps.sessionJudge` with `account: { id, model }`),
  at the decision's configured model. A switch to a plan sets every model to the account's Efficient tier launch id,
  as for Anthropic and Bedrock, and is saved only after each distinct model answers a test decision in a session.
- The session shares the project-question path's refusals and its gate of two at once
  (`daemon/project-question.ts` `prepareAccountQuestion`): a plan that is paused, over its cap, signed out or whose
  Codex isn't ready declines, and the call falls back to rules with `PLAN_LOGIN_CANT_ASK_NOW`.
- The limits decisions and the ownership test keep their rules on a plan Decisions account
  (`PLAN_LOGIN_KEEPS_LIMIT_RULES`): `ready()` is false for them, so a lane keeps its own permission judge; their
  fallback reads no key and reports nothing to the outage watch.
- A plan's session outcome sets `lastFallback` (it is the Decisions account) but never `onCallHealth`.
- Sizing asks the judge with no Decisions account when the task's project runs on a plan login, and stakeholder
  triage passes its card's project, so a plan-only project's own login answers sizing, `test_value` and triage.
- Settings › Decisions lists plan logins in its Account select and says a plan answers each decision in a short
  session and that the limits decisions keep their rules (`PLAN_LOGIN_DECIDES_IN_SESSION`); its state reads Signed
  in or Not signed in instead of a key's state. The Accounts table's Decisions column reads "In a session" for a plan.

## Why

Provider parity: a builder on a plan alone saw every decision fall back to rules. A plan has no API for a quick call,
but the one-shot session the judge already used for plan-only projects answers the decisions off a session's path
well enough, at the cost of a CLI start per call.

The limits decisions stay off plan sessions because they sit on a lane's path: a CLI start per tool call would slow
every lane, and a paused or capped plan would turn a limits call into a fallback storm that raises the outage card.

Turned down: widening `powersDecisions` to include plans (its callers read an API key); running every decision,
limits included, in sessions; asking the builder to add an API account to get judgment.
