# A second gate runs only beside a light one, and a held copy frees its slot

- **Date:** 2026-12-06
- **Amends:** `decisions/2026-10-28-gate-slots.md` (one gate at a time, no setting);
  `decisions/2026-12-05-a-copy-waiting-on-another-task-lends-it-its-slot.md` (a copy waiting on the builder
  keeps its slot); `decisions/2026-12-05-a-run-that-needs-the-builder-ends-holding-only-its-branch.md` (M4)

## Decision

- **Gate slots are a ceiling of 2 by default; cost decides.** A gate that finds a gate running starts only
  when `admitGate` (`verify/gate-admission.ts`) says so:
  - **at most one gate per project at a time**: gates of one project share its checkout, its fixed ports, its
    Docker database or dev stack and its base fetches, so a second slot takes a gate of a different project only;
  - it and every running gate have a measured wall time under 180 seconds (median of the command's last 10
    passing runs, the units the history is recorded in); a gate with no passing run counts as heavy, so
    unmeasured gates run alone as before;
  - the one-minute load is under one per core (the load guard declares an overload at 1.25 times the cores).
    The first gate always runs. The cores are not a check: each gate is given its share when it starts
    (`coreShare` over the busy lanes and the gates running then), so the second gate gets half, and the first
    keeps the budget it started with. A Settings value or `TENDB_GATE_SLOTS` still wins over the default and is
    a ceiling the same way.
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
