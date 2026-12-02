# Task 4: ship gates

Read the index's Brief and Global Constraints first. Size: Core (delivery). Depends on task 3. Implements spec §4's
ship-gate table.

**Files:** `apps/daemon/src/delivery/ship.ts` (`shipBlame`, `decide` in `runShipCheck`);
`delivery/gate-failure-action.ts`; `daemon/start.ts` (injects `gateFacts`).

**Design:** in the project's own folder, `shipBlame` reads `gateFacts` for the batch's done tasks; in a worktree
or copy, a failure outside the batch is the base's, a crash is infra, else own. `gateFailureAction` maps own to the
fix task, foreign to a hold until no owner is left, unowned to the project fix task and a hold, infra to a rerun,
and the base to one rerun and then "outside twice".

**Tests:** `gate-failure-action.test.ts`'s rows rewritten to the new table; `ship-gate-failures.test.ts` kept.
