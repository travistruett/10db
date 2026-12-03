# Plan: separate copies run in parallel under Commit Directly

Size: **Core** (worktrees, the copy queue, admission). Milestone 2 of
`docs/superpowers/specs/2026-12-02-10db-workspace-modes-design.md` (§1.1, §1.3, §1.6). Three tasks, two tracks, one
pull request. It starts once the folder turn (milestone 1) has merged.

## Brief

- **What changes for you:** a Commit Directly project cuts copies up to Most Tasks at Once instead of one at a time;
  the rest wait their turn, oldest first. New work waits while memory is short, and Factory says "Memory Low". Add a
  Fix Task joins only a failed copy.
- **What it buys:** the tasks you place in copies run together. Ampsio's four queued copies start.
- **What could go wrong, and how we'd know:** memory. The hold is new and its Docker reading is a sum of container
  stats; if it flaps or never clears, Factory's pill shows it and lanes stop starting. Landings are still one at a
  time, so copies pile up at "landing" when gates are slow.
- **Calls you might disagree with:** landing and failed copies don't count against the cap; the memory hold never
  holds a gate, a landing or a teardown; the floor is one number (2 GB) in Capacity.
- **Needed from you:** nothing. Tasks are still placed one by one until milestone 3.

## Global constraints

- Root `AGENTS.md`, `.claude/rules/code-style.md`, `.claude/rules/testing.md`. No migration: Capacity is a stored
  setting and the journal is unchanged.
- Run related tests only (`pnpm exec vitest related <files> --maxWorkers=2`), typecheck and lint what changed.
- Commit after each green step, naming every path. Scratch goes in `<scratch>/<your name>/`.
- Landing is untouched: the ship queue per project, the repo lock and `raced` already serialize it.
- Provider parity: nothing here reads the account or provider.

## Interfaces

```ts
// packages/db/src/store/local-copies.ts (replaces copyInProgressOf)
/** The project's copies being cut or worked on: CUTTING or OPEN with a journal step that is not `queued`. */
export function copiesAtWorkOf(db: DbReader, projectId: ProjectId): BatchDto[];

// apps/daemon/src/load/memory.ts
export interface MemoryReading {
  /** macOS memory pressure: 1 normal, 2 warning, 4 critical; null when it cannot be read. */
  readonly pressure: number | null;
  /** The container engine's memory limit less its containers' use; null with no engine or no read. */
  readonly engineFreeBytes: number | null;
  readonly floorBytes: number;
}
export interface MemoryHoldOptions {
  /** Whether a lane or gate of 10db's is running; wired in `daemon/start.ts` by track A. */
  busy(): boolean;
  floorBytes(): number;
  // the readers, the clock, the inbox and the logger, as `DiskHoldOptions` has them
}
export interface MemoryHold {
  /** Whether new lanes and cuts wait for memory. */
  holding(): boolean;
  reading(): MemoryReading;
  start(): void;
  stop(): void;
}

// packages/contracts/src/admission.ts
export const AdmissionHoldKind = { Load: 'load', Disk: 'disk', LaneCap: 'lane_cap', Memory: 'memory' } as const;
```

## State and event table

The spec's table under "1.1 The cap and the queue". Rows are design, not a test list.

## Tracks and tasks

- Track A, one implementer: task 1 then task 2 (both in `delivery/start.ts`). It owns the copy queue's wiring in
  `daemon/start.ts`.
- Track B, one implementer: task 3. In `daemon/start.ts` it touches only the admission lines; it merges into track
  A's branch second.
- Run before review: `apps/desktop/e2e/loop.spec.ts`'s copy section is extended by track A to start two copy tasks
  and see both open at once; the pill and the panel are clicked through in the dev window.

1. **The cap and the queue** (`task-1.md`).
2. **Add a Fix Task joins only a failed copy** (`task-2.md`).
3. **The memory hold** (`task-3.md`).
