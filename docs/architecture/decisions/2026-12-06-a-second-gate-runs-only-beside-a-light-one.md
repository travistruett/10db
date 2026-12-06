# A second gate runs only beside a light one, and a held copy frees its slot

- **Date:** 2026-12-06
- **Amends:** `decisions/2026-10-28-gate-slots.md` (one gate at a time, no setting);
  `decisions/2026-12-05-a-copy-waiting-on-another-task-lends-it-its-slot.md` (a copy waiting on the builder
  keeps its slot); `decisions/2026-12-05-a-run-that-needs-the-builder-ends-holding-only-its-branch.md` (M4)

## Decision

- **Gate slots are a ceiling of 2 by default; cost decides.** A gate that finds a gate running starts only
  when `admitGate` (`verify/gate-admission.ts`) says so: it and every running gate have a measured cost under
  600 core-seconds (median wall seconds of the command's last 10 passing runs in the project times the cores
  the gate is held to), their cores together fit the Mac, and the one-minute load is under one per core (the
  load guard declares an overload at two). A gate with no passing run recorded counts as heavy, so a project's
  first gates run one at a time, as before. The first gate always runs. A Settings › Capacity value, or
  `TENDB_GATE_SLOTS`, still wins over the default and is now a ceiling the same way.
- **What a trial reads.** `gate.started` carries `slotWaitMs`, `loadAtStart` and `gatesRunning`; `gate.finished`
  already has `durationMs`; `limitGates` logs the same for every gate that waited or started beside another.
- **A copy whose every unfinished run ended holding only its branch frees its copy slot** at once
  (`heldOnBranch`, `delivery/copy-slots.ts`). Its worktree, branch and databases stay and nothing tears it
  down, so the answer that requeues a run finds the copy as it was; the copy counts again as soon as a run is
  requeued, and no new copy is cut while the count is over the cap. Any other copy waiting on the builder keeps
  its slot, and none is released on a timer.
- A copy app's start-to-ready time (`runCopyApp`'s `readyMs`) is logged for a task's copy; a pass's is
  `passes.copy_ready_ms`.

## Why

Measured over 14 days in the installed app: gate slot wait totalled 2,490 minutes (145 waits over 5 minutes),
while 85% of the 1,359 passing gates took under 3 minutes. Most gates are light, so a second slot for light
gates removes most of the wait, and the cost and load checks keep two heavy suites from ever overlapping.

## Cost

A copy released by a hold may count past the cap when its run is requeued while others took the room. The
memory hold still stops new work, and the copy is never torn down. A copy's running processes are not stopped by
this change: a held run has no session, and the app a pass keeps up is the pass's own.
