# The agent skill may start a suite's live eval, on the project's account and within the cap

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

`eval-run` starts the run with the preview's hash and names no account, so the run bills the project's own account
and the daemon hands the run that account's key; an agent never asks the builder for a key. The cap is 10db's
default, or a lower `--cap`: the command refuses a cap above the default, and the daemon refuses one above
`EVAL_LIVE_MAX_CAP_USD`. Everything the daemon already enforces still holds: one live run per project, the suite's
time limit, the preview-hash check and every refusal, which the skill prints in the window's words
(`EVAL_LIVE_REFUSAL_TEXT`).

Stop (`POST .../live/runs/:runId/stop`) and sweeps (`POST .../sweeps`, `.../sweeps/:sweepId/stop`) stay refused
to the skill.

Every account kind may run, as the window's Run does. Where spend is `live` (OpenRouter) 10db stops the run at the
cap. Where it is `reported` (an API key, Bedrock) or `unmeasured` (a plan) no dollar cap holds; the run goes ahead,
`eval-run` says so in its output and names the time limit that stops it.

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
- Letting the agent pick the account or raise the cap: both widen what an agent may spend beyond what the builder
  set as the project's default.
