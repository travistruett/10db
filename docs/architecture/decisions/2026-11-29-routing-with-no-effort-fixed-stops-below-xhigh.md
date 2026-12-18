# Routing with no effort fixed stops below xhigh

- **Date:** 2026-11-29
- **Amends:** `decisions/2026-11-07-one-function-chooses-a-steps-model.md` (inside the pool, and the role's default effort)
- **Amended by:** `decisions/2026-11-30-each-default-cell-names-a-tier-and-an-effort.md`, for the fallback rungs' effort

## Decision

- `chooseModel` considers only profiles at high effort or below when no effort is fixed (no task pin, cell effort or
  kind effort). If the pool holds nothing at high or below, it keeps the pool as it is, so a step is never refused.
  A fixed effort works as before: each model at that effort or the nearest it offers.
- Escalation (`escalateStep`) is unchanged and still climbs to xhigh or max by score, so only an escalation, a task's
  pin or a builder's own setting reaches them.
- The role defaults' effort, used when no score can route a step and for a Plan conversation, is one level lower:
  medium for Plan, Plan review, Implement and Review, low for QA. The rigors' fallback rungs add one effort for Careful
  and Critical, so the highest is high.

## Why

The default cells now fix an effort (`decisions/2026-11-29-the-playbooks-default-picks-follow-claudes-effort-guidance.md`),
but a builder can clear a cell's effort, and a model that offers nothing at medium would otherwise snap to xhigh. The
guard keeps "no default pick uses xhigh or max" true for every account, Codex included, without a rule per provider.
