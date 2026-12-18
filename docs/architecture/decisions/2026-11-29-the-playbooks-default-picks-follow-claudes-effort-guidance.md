# The playbook's default picks are a minimum plus an effort, never above high

- **Date:** 2026-11-29
- **Amends:** `decisions/2026-11-13-work-is-sized-by-rigor-and-one-playbook.md` (the playbook's default cells)
- **Superseded by:** `decisions/2026-11-30-each-default-cell-names-a-tier-and-an-effort.md`

## Decision

Every default cell names a minimum Intelligence score and an effort. The router's rule is unchanged: the cheapest
profile, at that effort, that scores at least the minimum. Effort is no longer left to the router, which treated it
as a substitute for a bigger model (an `Efficient` model at `max` beat a `Balanced` one at `medium` on price).

| Rigor    | Step        | Minimum | Effort | Before                  |
| -------- | ----------- | ------- | ------ | ----------------------- |
| Light    | Implement   | 28      | medium | at least 35, any effort |
| Standard | Implement   | 32      | medium | at least 40, any effort |
| Standard | Review      | 32      | medium | at least 40, any effort |
| Careful  | Plan        | 45      | medium | at least 45, any effort |
| Careful  | Implement   | 45      | medium | at least 45, any effort |
| Careful  | Review      | 48      | medium | at least 48, any effort |
| Critical | Plan        | 50      | medium | at least 50, any effort |
| Critical | Plan review | 52      | high   | at least 52, any effort |
| Critical | Implement   | 50      | medium | at least 50, any effort |
| Critical | Review      | 52      | high   | at least 52, any effort |
| Critical | QA          | 35      | medium | at least 35, any effort |

- **Critical is floored by effort, not by luck of price.** Plan and Implement run at medium or above, Review and Plan
  review at high or above (Fable at low had a 33 of 95 first-pass rate with 29 escalations on 10db's own counters;
  at high, 31 of 33). The cell's effort is the floor; a kind's override still only raises it.
- **No default reaches xhigh or max.** A cell's effort is high at most; the unscored fallback rung is high at most;
  and `chooseModel` with no effort fixed (a cell a builder cleared) considers profiles up to high only, keeping the
  rest only when nothing lower exists so a step is never refused. Only `escalateStep`, a task's effort pin or a
  builder's own cell or kind setting reaches them. A step that needs more than high takes a stronger model at a lower
  effort ("If you're past high, test the next model up at a lower effort instead").
- **Light implement and Critical QA leave Haiku at max.** Haiku is for classification, routing and extraction; at
  medium it no longer clears Critical QA's 35, so QA takes the next model that does. Light's minimum is lowered to 28
  so a Balanced model at medium clears it: Sonnet at low or medium scores under 35.
- **Standard runs Sonnet at medium as a trial.** Claude's guidance puts repeated agent tasks such as review on Sonnet at
  medium, and Standard implement and review are the largest volume (1,219 of about 3,000 Claude steps). Effort alone
  backfires: Sonnet at medium scores under 40, so the router would have jumped to Opus. The minimum is lowered to 32
  with the effort.
- **Unscored fallback drops one effort level.** `ROLE_DEFAULT` is medium for Plan, Plan review, Implement and Review and
  low for QA. Light and Standard run it as it is, Careful and Critical one effort up, so the highest unscored rung is
  high (it was xhigh).
- **Kept as they are:** Careful on Opus at medium, the Fable at high review that security, auth and migration kinds
  add, resumed fixes (`fixBy`), and the cheap judge.
- **The minimums are 10db's own thresholds, not index data.** A minimum is tuned against the scores the account has
  synced; where a model's score at medium falls just under its cell's minimum the router takes the next model up, which
  is the safe direction.

### The Standard trial

The Standard cells at medium are kept only if the first-pass rate holds. The change merged on 2026-11-29 (the first day
of the trial); on or after 2026-12-06 the follow-up task records, for Standard implement and review separately, the steps
run, first-pass steps, escalations and usage (tokens and dollars per step) for the week before and the week after, from
the profiles' `stepsRun`, `firstPassSteps` and `escalations` counters and the usage ledger. Before the change, the
counters held 1,219 Standard steps of about 3,000 Claude steps. If the first-pass rate falls by more than five points or
escalations rise, the cells return to minimum 40 at high effort by a new decision file.

## Per provider

- **Claude plan, Bedrock and API key** get the same picks: a Claude account's models and efforts are the same
  profiles whichever way it is billed, and a Bedrock price only moves the budget-ceiling comparison.
- **Codex (ChatGPT plan)** gets the same cells. It has no Haiku, so Light implement and Standard run on the cheapest
  Codex model that clears the minimum at medium, and Careful, which used to land on Terra at xhigh, runs the cheapest
  model that clears 45 at medium. Its defaults, by cell, are listed below; each is the cheapest Codex profile at the
  effort shown that scores at least the minimum, found by the router from the synced scores. None is xhigh, and where a
  Codex model offers no medium the nearest effort of that model is taken, never above high:
  - Light implement: at least 28, medium.
  - Standard implement and review: at least 32, medium.
  - Careful plan and implement: at least 45, medium; review: at least 48, medium.
  - Critical plan and implement: at least 50, medium; plan review and review: at least 52, high; QA: at least 35, medium.
  - Unscored, with no synced score: Light and Standard run the Efficient or Balanced tier at medium, Careful and
    Critical the top of Capable and Frontier at high, QA at low or medium.

  Bands are not named in a cell: Codex's rungs are skewed by gpt-5.4-pro's price, so a cell says a minimum and an effort.

## Why

A Fable review of Claude's current model and effort guidance against `apps/daemon/src/routing/` found that the router
chose the cheapest profile at or above a minimum at any effort, so it bought extra effort in place of a bigger model:
Fable at low on Critical, Haiku at max on Light and Critical QA, Terra at xhigh on Codex Careful. Fixing the effort in
each cell makes a pick predictable and makes a step that needs more climb a model rung, which is what the guidance
recommends and what escalation already does.
