# Task 3: the lane-gate hold

Read the index's Brief and Global Constraints first. Size: Core (recovery). Depends on task 2. Implements spec §4's
Hold details and its "Before stage 3" rule.

**Files:** `apps/daemon/src/runner/runner.ts` (`laneGateBlame`, `holdGate`); `runner/gate-foreign-hold.ts`
(`waitForForeignFiles`); new `delivery/unowned-fix.ts`; `scheduler/queue-waits.ts` (`gateFix`, `gateCrash`).

**State-table rows:** every row of the index's table.

**Design:**

- The hold applies to timeouts too; own and base take the attempt path unchanged.
- foreign: the `gate-held:<id>` notice names the owner, the owner gets `gate-foreign:<holder>` with the failing
  lines, and `waitForForeignFiles` ends a committed path's hold only when it is committed again.
- unowned: `fileUnownedFix` (app setting `gate_unowned.<projectId>.<hash>`) and `waitForUnownedFix`.
- infra: `ctl.infraRerun` gives one free rerun; a shared repeat waits `INFRA_RERUN_MS` on the injected clock.
- `heldAreas` is the run's active area claims.

**Tests:** in `runner.test.ts`, on the real pipeline (`createTestEngine`) and real git: the evidence rule charges
a run that broke another's committed file at once, and a hold ends when its owner is cancelled. The built hold
case is folded in.
