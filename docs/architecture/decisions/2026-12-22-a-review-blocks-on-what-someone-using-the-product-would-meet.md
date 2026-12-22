# A review blocks on what someone using the product would meet

- **Date:** 2026-12-22

## Decision

Every review role is told what "blocking" means, in one place (`BLOCKING_RULE` in `briefing/prompts.ts`): a criterion that
fails in ordinary use, a wrong result, something that worked and no longer does, and lost, damaged or exposed data. A rare
case, a thinner test than it could be, or a better design is reported without blocking. The product is judged as it is
now, not as it may grow. Data and trust come first: what loses or exposes data, or weakens a trust boundary, blocks at
every stage and in an unusual case too, unless only an accident made of several unlikely steps gets there.

It is in the brief, not only in 10db's personas, so a builder's own reviewer has it too, on every kind of account.

## Why

- 58 blocking findings of past stopped runs were sorted by readers who did not see the rule: 17 had to hold the work, 21
  could wait and 20 were never worth doing. Read again with the rule, all 17 still block and 24 of the 58 no longer do.
- Turned down: shipping at the last round with minor findings filed, which leaves the reviewer calling them blockers; and
  counting how fast blockers fall, which says nothing of what they are.
