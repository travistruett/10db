# The agent skill may start a suite's live eval, on the account 10db picks and within the cap

- **Date:** 2026-12-12
- **Amends:** `decisions/2026-12-01-the-agent-skill-reaches-only-the-routes-it-names.md` and
  `decisions/2026-11-30-a-live-eval-bills-an-account-the-builder-picks.md`

## Decision

The `10db-task` skill's token reaches four live-eval routes, each named in `AGENT_SKILL_ALLOWED` with the command
that calls it:

- `GET /projects/:projectId/evals/:suiteKey/live` (the preview) and `GET .../live/billing` (the default cap and the
  estimate), read by `eval-run`;
- `POST /projects/:projectId/evals/:suiteKey/live/runs`, called by `eval-run`;
- `GET /projects/:projectId/evals/live/runs`, read by `eval-runs`.

`eval-run` starts the run with the preview's hash and names no account, so the daemon picks the account as the
window's default does: the project's account when it can pay for the key the suite takes, else the builder's
default account, else the first account that can pay. The daemon hands the run that account's key, so an agent
never asks the builder for one, and `eval-run` prints the account billed. The cap is 10db's default (half again
the last run's cost, at least $1), or a lower `--cap`.

The daemon holds both bounds for the skill's token, not only the command: it answers 403 to a start that names an
account or a cap above the default, and to a billing read that names an account. Everything the daemon already
enforces still holds: one live run per project, the suite's time limit, the preview-hash check and every refusal,
which the skill prints in the window's words (`EVAL_LIVE_REFUSAL_TEXT`).

Stop (`POST .../live/runs/:runId/stop`) and sweeps (`POST .../sweeps`, `.../sweeps/:sweepId/stop`) stay refused
to the skill.

A project on any kind of account may run, as the window's Run does. What differs is which account pays for a
suite that takes a key, since only a key the suite's provider takes can pay (`PAYS_FOR`):

- A project on OpenRouter, for a suite that takes an OpenRouter key: its own account pays, spend is read live and
  10db stops the run at the cap.
- A project on an Anthropic or OpenAI API key, for a suite that takes that provider's key: its own account pays.
  Spend is only what the eval's report gives, so no dollar cap holds; the run goes ahead, `eval-run` says so and
  names the time limit that stops it.
- A project on a Claude plan, a ChatGPT plan or Bedrock, or one whose account is another provider's than the
  suite's key: its own account can't pay, so another of the builder's accounts does, picked as above, capped or
  not by that account's kind. With no account that can pay, the daemon refuses (`no_account`) in its own words.
- A suite that takes no key from 10db bills no account and has no cap; the time limit stops it.

## Why

The builder asked (2026-12-12, AMP-194) that agents run a project's live evals through 10db instead of asking
for a key: an agent that finished a registered task and its eval could not record the measurement. The money is
the builder's, so the bound is the daemon's own: the per-run cap where spend is metered, the time limit everywhere,
and one run at a time per project.

Turned down:

- Asking the builder for a key: the problem the change solves, and a second key path beside the account 10db
  already holds.
- Refusing accounts where no dollar cap holds: it would make live evals an OpenRouter-only feature for agents,
  against provider parity; the window runs them on every account and says what it can't bound.
- Allowing Stop: stopping is the builder's control over money already spent, and a run the agent can stop is one
  it might restart in a loop. The time limit and the cap end a run the agent started.
- Letting the agent pick the account or raise the cap: both widen what an agent may spend beyond the window's
  defaults, and the maximum cap is $500 against a default that starts at $1.
- Refusing a project whose own account can't pay for the suite's key: it would shut out every project on a plan
  or Bedrock, against provider parity; the window bills another account there too.
