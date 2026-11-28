# Task 9: gate limits sized for the host are set from Settings

Read the index's Brief and Global Constraints first. Size: Feature. Goal task
`tsk_01a21a42-37a8-7509-8ffa-c5e669046e71`. No dependency; no Rust. One implementer, end to end.

**Already on main (#1047), not to rebuild:** Settings › Capacity with Tasks at Once on This Mac and Free Disk to
Keep, saved on blur, read every tick; the project and account caps listed read-only; the load hold, which
already scales with cores (2x, ending below 1.5x).

**Files:** `packages/contracts/src/admission.ts`; `apps/daemon/src/verify/gate-slots.ts`;
`apps/daemon/src/load/capacity.ts`; `apps/daemon/src/daemon/start.ts` (near `createGateSlots`) and
`options-from-env.ts`; `apps/daemon/src/api/app.ts` (beside `/settings/capacity`);
`apps/desktop/src/views/settings/capacity-section.tsx`, `daemon/capacity-queries.ts`; the `AGENTS.md` of `load`
and `settings`.

**Implements**, exactly: `GATE_SLOTS_MAX`, `CapacitySettingsDto.gateSlots`, `MachineFactsDto`,
`suggestedCapacity`, `GateSlots.setLimit`. All are quoted at the end of this card.

**State-table rows:** none.

**What to build.**

- **Gates at Once**, 1 to 64, beside the lane cap. Saving calls `setLimit` at once: more slots grant waiting
  gates in their order (`Decides` before `Advice`, as `acquire` ranks them); fewer let running gates finish and
  grant none until the count falls below the limit. `setLimit` refuses what `createGateSlots` refuses.
- **Which value wins:** the saved setting; when none was ever saved, `TENDB_GATE_SLOTS`; else 1. The stored
  setting may lack `gateSlots` (saved before this change), which the DTO's default reads as 1: keep "never
  saved" apart from "saved as 1" by reading the raw setting for the key.
- **`GET /settings/capacity` answers the values in effect:** `gateSlots` is the limit the slots hold now, from
  the environment when that is what set it. The page saves the whole setting on each field's blur, so a lane-cap
  save sends back the gate limit it was shown; with the stored default it would write 1 over an
  environment-set limit and halve the gates mid-run.
- **Classify the new GET** (`/settings/capacity/machine`) in `screens/render-access.ts` and `dev-ui-access.ts`,
  as `/settings/capacity` is there, and run the contracts generator.
- **This Mac's facts:** `GET /settings/capacity/machine` answers `availableParallelism()`, `totalmem()` and
  `suggestedCapacity` of the two. Capacity shows "N cores · M GB" and, under each limit, "Suggested for this
  Mac: X" with Use when it differs. Nothing is applied alone.
- `suggestedCapacity`: lanes `min(floor(cores / 2), floor(GB / 4))` clamped to 4..32; gates
  `min(floor(cores / 8), floor(GB / 8))` clamped to 1..8.

**Tests.**

- One `it.each` on `suggestedCapacity` (a pure rule table): 10 cores and 32 GB, 40 and 48, 4 and 8, 64 and 512.
- One test beside `gate-slots.ts` (it has none): `setLimit` raised while gates wait, and lowered while gates
  run. It is not core, so it counts against the pull request's non-core cap.
- Extend the core flow that already opens Settings (`loop.spec.ts` opens Billing): Gates at Once saves and the
  facts line shows.

`Value: protects=a changed gate limit takes effect without a restart and never stops a running gate;
fails_when=waiters stay parked after the limit rises, or more gates run than a lowered limit allows once the
running ones end; why_new=not core, one of the pull request's non-core tests and within the cap (the suggestion table is a pure
rule table); no_claim=the queue wait on a real project`.

**The measurement.** The goal asks for the gate queue wait with 8 queued tasks, before and after. It needs a
real project's gate on the Studio, so the pull request says "unverified until measured on the Studio" and names
how: 8 tasks queued, Gates at Once at 1 and then at the suggested value, the gate wait read from each task's
timeline.

**Spec:** none in the remote-host design; `docs/architecture/decisions/2026-11-14-one-admission-gate-holds-lanes-on-load-disk-and-a-machine-cap.md`.

## Quoted from the index

The index is the source; these are copied from it word for word.

**Interfaces.**

```ts
// packages/contracts/src/admission.ts
export const GATE_SLOTS_MAX = 64;
export const CapacitySettingsDto = z.object({ machineLaneCap, diskFloorGb, // as today, then:
  gateSlots: z.number().int().min(1).max(GATE_SLOTS_MAX).default(1) });
// GET /settings/capacity answers the values in effect, so `gateSlots` is the limit the slots hold now.
export const MachineFactsDto = z.object({ cores: z.int().positive(), memoryBytes: z.number().positive(),
  suggested: z.object({ machineLaneCap: z.int(), gateSlots: z.int() }) }); // GET /settings/capacity/machine
export function suggestedCapacity(cores: number, memoryBytes: number): { machineLaneCap: number; gateSlots: number };
// apps/daemon/src/verify/gate-slots.ts
setLimit(limit: number): void; // more slots grant waiters at once; fewer let running gates finish
```
