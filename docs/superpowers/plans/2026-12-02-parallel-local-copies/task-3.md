# Task 3: the memory hold

Read the index's Brief, Global constraints and Interfaces first. Spec section: "1.3 Memory in admission".

## Files

- New `apps/daemon/src/load/memory.ts`, shaped like `load/disk.ts` (read it first), and `load/AGENTS.md`.
- `apps/daemon/src/load/capacity.ts`: `memoryFloorGb` in the stored Capacity setting, default 2, with its zod
  schema; `packages/contracts/src/admission.ts` (`AdmissionHoldKind.Memory`, the reading on `AdmissionDto`).
- `apps/daemon/src/scheduler/admission.ts`: `held()` and `admissionHolds` (the line: "New lanes wait: memory is
  short (<what>). They start again when it eases.").
- `apps/daemon/src/daemon/start.ts`: wire it where the disk hold is wired (about lines 1531-1567); call the copy
  queue's advance when the hold clears.
- `apps/daemon/src/sandbox/engine-call.ts` and `sandbox/docker-access.ts`: read only, for the engine socket.
- `apps/desktop/src/views/factory/admission-note.tsx` (pill "Memory Low") and the Capacity settings page (one number
  field, "Memory Floor", GB, beside the disk floor).
- A new decision, `docs/architecture/decisions/2026-12-02-new-work-waits-while-memory-is-short.md`, amending
  `2026-11-14-one-admission-gate-holds-lanes-on-load-disk-and-a-machine-cap.md`.

## What it must do

- Sample every 30 s on a timer of its own (inject the clock and both readers):
  - host: `sysctl -n kern.memorystatus_vm_pressure_level` through a child process, parsed with zod; anything but
    1, 2 or 4, or a failure, is null;
  - engine: only when some project has Docker on (`sandboxDocker` or the auto-docker need): `GET /info` for
    `MemTotal`, `GET /containers/json`, then `GET /containers/<id>/stats?stream=false&one-shot=true` for each, in
    parallel with a 5 s limit; free is `MemTotal` less the sum of `memory_stats.usage` less `inactive_file` where
    given. Any failure is null.
- Holds when pressure is 2 or 4, or engine free is below the floor. Clears when pressure is 1 (or null) and engine
  free is above the floor plus 1 GB (or null). A null reading never holds.
- It holds new lanes and cuts through `admission.held()` only. It is **not** passed to `limitGates`, the runner's
  gate hold, ship, teardown or dev-migrate: those free memory.
- No Inbox card: Factory's pill and its hover line say it. (The disk hold raises a card because the builder must
  free disk; memory eases as work lands.)
- When it clears, it calls the callback the daemon wires to `advanceCopyQueue`, and the scheduler's wake.

## Tests (only these)

- One pure rule-table test of hold and clear (`load/memory.test.ts`): the readings above against holding, with the
  margin and the null cases. Value card `why_new=admission rule table (pure rule table)`. No test of the engine
  calls or the sysctl.
