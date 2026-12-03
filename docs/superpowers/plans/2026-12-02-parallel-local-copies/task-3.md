# Task 3: the memory hold

Read the index's Brief, Global constraints and Interfaces first. Spec section: "1.3 Memory in admission".

## Files

- New `apps/daemon/src/load/memory.ts`, shaped like `load/disk.ts` (read it first), and `load/AGENTS.md`.
- `apps/daemon/src/load/capacity.ts`: `memoryFloorGb` in the stored Capacity setting, default 2. No database
  migration, but each field is named: `readCapacitySetting` and `setCapacitySettings` (a missing value reads as the
  default, never as unreadable; an older app's PUT keeps the saved value, as `gateSlots` does).
- `packages/contracts/src/admission.ts`: `AdmissionHoldKind.Memory`, `CapacityField`, `DEFAULT_CAPACITY_SETTINGS`,
  `AdmissionHoldDto.kind`'s list, the reading on `AdmissionDto`. Regenerate `packages/contracts/generated/` and the
  settings index (`pnpm --filter @10db/desktop generate:settings-index`).
- `apps/daemon/src/scheduler/admission.ts`: `held()` and `admissionHolds` (the line: "New lanes wait: memory is
  short (<what>). They start again when it eases.").
- `apps/daemon/src/daemon/start.ts`: wire it where the disk hold is wired (about lines 1531-1567). Track A wires
  the copy queue's `held` there; touch only the admission lines.
- `apps/daemon/src/sandbox/engine-call.ts` and `sandbox/docker-access.ts`: read only, for the engine socket.
- `apps/desktop/src/views/factory/admission-note.tsx` (pill "Memory Low") and the Capacity settings page (one number
  field, "Memory Floor", GB, beside the disk floor).
- A new decision file in the decisions folder, named `2026-12-02-new-work-waits-while-memory-is-short`, amending
  `2026-11-14-one-admission-gate-holds-lanes-on-load-disk-and-a-machine-cap.md`.

## What it must do

- Sample every 30 s on a timer of its own (inject the clock and both readers):
  - host: `sysctl -n kern.memorystatus_vm_pressure_level` through a child process, parsed with zod; anything but
    1, 2 or 4, or a failure, is null;
  - engine: only when some project has Docker on (`sandboxDocker` or the auto-docker need): `GET /info` for
    `MemTotal`, `GET /containers/json`, then `GET /containers/<id>/stats?stream=false&one-shot=true` for each, in
    parallel with a 5 s limit; free is `MemTotal` less the sum of `memory_stats.usage` less
    `memory_stats.stats.inactive_file` (`total_inactive_file` on cgroup v1) where given. Every answer is parsed with
    zod; any failure is null. With several engine sockets, the lowest free counts. OrbStack reports its ceiling as
    `MemTotal`, so it reads high there; say so in the module note.
  - A sample is skipped while the last is in flight; the timer is unref'd and stopped at shutdown.
- Holds when:
  - pressure is 4 (critical); or
  - pressure is 2 (warning) **and** a lane or gate is running (inject `busy: () => boolean`): with nothing of
    10db's running, a warning is the builder's own apps and holding would never ease it; or
  - engine free is below the floor. A floor of 0 turns this clause off.
- Clears when none holds and engine free is above the floor plus 1 GB (or null). With a floor of 0 the engine clause
  is off, so no margin is waited for. A null reading never holds.
- Under a standing warning the hold lifts when the last lane ends, the next tick launches up to the cap, and it
  holds again: a burst throttle, not a bound. Say so in the module note.
- It holds new lanes and cuts through `admission.held()` only (a cut is held through track A's injected `held`). It
  is **not** passed to `limitGates`, the runner's gate hold, ship, teardown or dev-migrate: those free memory.
- `held()` also stops the next step of a copy that is already open, so a hold can outlast all work. A hold that has
  lasted 10 minutes with no lane or gate running raises one Inbox card, as the disk hold does (`load/card.ts`),
  saying what is short and opening Capacity; it is withdrawn when the hold clears.
- No wake of its own: the scheduler's tick advances the copy queue once admission is not held (task 1).

## Tests (only these)

- One pure rule-table test of hold and clear (`load/memory.test.ts`): the readings above against holding, with the
  margin, the warning-while-idle case, the floor of 0 and the null cases. Value card `why_new=admission rule table (pure rule table)`. No test of the engine
  calls or the sysctl.
