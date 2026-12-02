# Task 1: the pure core

Read the index's Brief and Global Constraints first. Size: Core (a recovery rule table). No dependency.
Implements spec §4's table.

**Files:** new `apps/daemon/src/delivery/gate-blame.ts` and `gate-infra-lines.ts`, exported from
`delivery/index.ts`.

**Implements:** `gateBlame(facts: GateFacts): GateBlame`; `infraLineOf(tail)`; `infraSignature(line, command)`.

**Rows:** the decision's eight. A crash or a timeout is read first, whatever files its output names: one free
rerun, then a timed rerun when another run shares it, else own. Then rows 1 to 5 and 8, in order. A mix of
classes falls to own. Every failing test file must be foreign
for row 2, as `foreignGateFailure` required. Row 4 is own when `fixBlocked` (the fix task would claim an area the
run holds).

**Tests:** `gate-blame.test.ts` and `gate-infra-lines.test.ts`, pure `it.each` tables. The infrastructure lines
are fed tails shaped like §1's (a dropped database connection, a crashed type checker, a killed process); the
crash tasks' real gate evidence was not reachable from a lane.
