# Task 8: the loop's plan and check gates

Read the index's Brief and Global Constraints first. Size: Core (a no-gate loop task lands with no builder check).
Depends on task 6. Run it after task 7, since both edit `runner.ts`.

**Files:**

- `apps/daemon/src/runner/plan-approval.ts`: the `replan` variant and the `loop` parameter of `planGate`.
- `apps/daemon/src/runner/runner.ts`: the plan gate's call site (around line 2674) and `finishWithoutGate` (around
  line 6171).
- `apps/daemon/src/runner/plan-gate.test.ts` and `apps/daemon/src/runner/runner.test.ts`: extend (below).
- `apps/daemon/src/runner/AGENTS.md` and `apps/daemon/src/acceptance/AGENTS.md`. The second loses its "never a
  no-gate project" clause for loop tasks.
- `docs/architecture/decisions/2026-12-01-acceptance-and-try-it-cards-stop.md` (task 3's file): add call 5.

**Implements**, exactly (index, Interfaces): `PlanGate` (`replan`) and `planGate`'s `loop` parameter. **Calls:**
`isLoopTask`, `acceptanceAfter` and `sendBackForAcceptance` (runner internals), `landThenDone`, `markDone`,
`sendBackPlan`'s internals, and `rowProcess`.

**Plan (G5, G6).** `planGate(steps, to, asking, loop)`. With `loop` set, `asking` is ignored.

- A named call (`builderCalls` non-empty, from the plan or its review) stays `card` with its `owns` (G5).
- Every doubt return (no plan, no call list, no approving plan review, a review with no call list) becomes `{ kind:
  'replan', reason }` while `loop.replansLeft`, else `ahead`.
- At the call site, `replansLeft` is the number of Plan results in `row.steps`, minus one, compared with
  `rowProcess(rigor, playbook).reviewRounds`. On `replan`, send the run back to its Plan step with the reason as the
  note. Do it the way `sendBackPlan` does, but inside the current write and with no card. `recordRuleMark` is not
  called for a loop task.

**Check (G4).** In `finishWithoutGate`, for a loop task whose run is at its last step (the place that calls
`waitForBuilder` today):

1. Read `acceptanceAfter(id, ctl, row, checkout, { command: '', summary: 'This project has no gate.' })` before the
   write, as the gate path does. Note that `acceptanceAfter` returns null unless the step is the last Implement. A
   no-gate run's last step may be a Review or a QA step, so read acceptance at the last Implement step's end.
   `finishWithoutGate` runs then too, and the same `moveAfter` decides.
2. In the write, `sendBackForAcceptance` exactly as the gate path calls it. A send-back returns as there (C4).
3. Otherwise, at the end of the steps, land as `approveCheck` does: `landThenDone`, or `markDone` when there is no
   lane branch. Do it in place of `waitForBuilder`, with the reason `no gate: verified by its steps`. No Check card
   is raised.

A no-gate project outside the loop is unchanged: it raises the BUILT Check card.

**State-table rows:** G4, G5, G6.

**Tests.**

- Extend `plan-gate.test.ts` (a pure rule table) with three rows: in the loop, a named call is still a card; no
  call list is `replan` with replans left; the same with none left is `ahead`.
- Add one `it` to `runner.test.ts`, through the real pipeline it already builds: a no-gate project with a loop
  setting and a Linear-linked task finishes Done with no Inbox item. The same task in a project with no loop setting
  raises one `check` card. This is core: it lands work with no human check.
- Commit value card: `protects=a no-gate loop task lands only after its own checks, and nothing else skips the
  Check card; fails_when=a non-loop project lands unchecked, or a loop task waits on a card; why_new=core: git
  merges with no human gate; no_claim=Linear`.

**Spec sections:** "3.2 The loop's cards", the Check and Plan rows.
