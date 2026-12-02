# Lane claims cover their work in a shared folder

## Brief

**Size: Core** (claims, git, recovery). Decision:
`docs/architecture/decisions/2026-12-02-a-lane-holds-its-claims-while-its-work-is-in-the-folder.md`.

**What changes for you.** In Your folder, a run's files are in the folder only while that run holds the claims that
cover them. When a run has to wait (on a prerequisite, another task's claim, or you), is cancelled, or fails, 10db first
moves its work onto its lane branch and puts its files back, then lets the claims go; when it starts again its work
comes back. Two areas that share files can no longer be held by two runs at once.

**What it buys.** The whole class of shared-folder failures from 2026-12-01/02 ends: runs charged for files they never
wrote until they fail, take-outs that sweep another lane's files, gates that test or time out on another lane's work,
and a half-present generated client taking `:8800` down. "Whose file is this?" gets one answer (the claim holder)
instead of byte matching.

**What could go wrong, and how we'd know.**
- A park that can't finish keeps the run's claims and its card says so; queued runs wait behind it (Factory's wait line
  names it). Measured: parks that fail per day.
- More waiting: overlapping areas now conflict, and a waiting run's work leaves the folder. Measured on Ampsio before and
  after: claim waits per hour, park and put-back seconds, gate durations.
- A put-back that conflicts with a newer base: handled as today's Retry put-back (the run starts with a notice), now on
  every restart after a wait instead of only after a failure.

**Calls you might disagree with.**
- A waiting run's work leaves your folder, so `:8800` shows a run's work only while it runs.
- Cancel keeps the work as kept work on the lane (a new start of the task puts it back) instead of leaving it in the
  folder.
- Overlapping areas conflict; you don't need to redraw Ampsio's areas, but some runs that ran together before will now
  queue.

**Needed from you:** nothing; reply to this brief to approve.

## Global Constraints

- Applies to lane runs only (`laneBranchOf(row) !== null`: Commit Directly, a gate, no batch, no pass). Batch worktrees,
  passes and runs without a lane are unchanged.
- One owner function. `claimedChanges`, the take-out/park, `gate-foreign-owner`, the watcher's holder checks and the
  landing's waiting-files check read ownership from one module (`delivery/folder-owners.ts`); no caller keeps its own
  rule. The byte matching of `pathsLanesCommitted` stays only as a backstop for work left before this ships.
- Never park under a live session. Parking requires `row.currentSessionId === null` and no lease, checked in the write
  that releases the claims.
- Parking holds `folderHold.reserveGitWhenFree` and runs on the project's Cut job queue, like today's take-out.
- Secret paths are never hashed, committed or put back (unchanged).
- Tests: `.claude/rules/testing.md`. This is core (claims, git, recovery): each card names its tests; prove each red
  first; real git and SQLite; no mocks of our own code.
- Comments and docs follow `.claude/rules/code-style.md`; `apps/daemon/src/runner/AGENTS.md`,
  `scheduler/AGENTS.md`, `delivery/AGENTS.md` are updated by the card that changes their module (word budgets apply).

## Provider parity

Daemon-side git and claims, identical for Claude (plan, Bedrock, API key) and Codex lanes. The live-session yield
(task 4) asks for `write_handoff` and an ended turn, which both providers' lanes have as MCP tools.

## Interfaces

```ts
// delivery/folder-owners.ts (task 1)
/** Every changed path in the project's own folder, with the unfinished run whose active claim covers it, or null. */
export async function folderOwners(
  deps: { db: DbReader; git: ClaimGit },
  projectId: ProjectId,
  paths?: readonly string[],
): Promise<ReadonlyMap<string, WorkstreamId | null>>;

// runner/lane-park.ts (task 2; lane-take-out.ts becomes its `failed` reason)
export const ParkReason = {
  Failed: 'failed', Prerequisite: 'prerequisite', ClaimWait: 'claim_wait', Person: 'person',
  Cancelled: 'cancelled', Taken: 'taken', Yield: 'yield',
} as const;
export type ParkReason = (typeof ParkReason)[keyof typeof ParkReason];
export type ParkOutcome = TakeOutOutcome; // kept | nothing | landed | off_base | failed (unchanged shape)
/** Queues a park of `id` on the project's Cut queue; resolves when the claims are released or kept. */
export function parkLane(ctx: ParkContext, id: WorkstreamId, reason: ParkReason): Promise<ParkOutcome>;
/** Whether the folder holds any of the run's work (lane-changed paths still changed, or uncommitted writes). */
export async function holdsFolderWork(deps: { db: DbReader; git: ClaimGit }, row: WorkstreamRow): Promise<boolean>;

// packages/db claims (task 3)
/** Pairs of area names whose globs share a tracked file, computed from `git ls-files` when areas are saved or the daemon starts. */
export function setAreaOverlaps(ctx: WriteContext, projectId: ProjectId, pairs: readonly (readonly [string, string])[]): void;
// claimConflictIn treats a requested area as held when an overlapping area is held (same scope).
```

## State table (design, not a test list)

| Run state / event                                   | Folder holds its work? | Today                         | After                                   |
| --------------------------------------------------- | ---------------------- | ----------------------------- | --------------------------------------- |
| Session ends, waits on prerequisite (runner ~3215)  | yes                    | releases, files stay          | park(prerequisite), then release        |
| Session ends, waits on a claim (runner ~3243)       | yes                    | releases, files stay          | park(claim_wait), then release          |
| Waiting on a person (claim-yield 184)               | yes                    | keeps (guarded)               | keeps (unchanged)                       |
| Waiting on a person                                 | no                     | releases                      | releases (unchanged)                    |
| Cancel / Abandon (cancelNow 1639)                   | yes                    | releases, files stay          | park(cancelled): kept work, release     |
| Queued holder's claim taken (`freeAwaitedClaims` 496) | yes                  | taken, files stay             | park(taken) first; take after           |
| Live session yields in a deadlock (claim-wait 549/619) | yes                 | yields, edits handed          | session asked to hand off; park(yield)  |
| `release_claim` by the agent (tools 578)            | yes, under that claim  | releases                      | refused with "commit or hand off first" |
| Migrations hazard give-back (runner 7396)           | yes, migrations        | releases                      | keeps until landed or parked            |
| Failed (take-out, #1215 release)                    | yes                    | take-out, release             | park(failed) (same)                     |
| Daemon start: lane run with no claims, work in folder | yes                  | nothing                       | park(recovered) sweep                   |
| Any of the above                                    | no                     | release                       | release (no git)                        |
| Starts again with kept work                         | —                      | put back at start (#1222)     | same                                    |

## Tracks and tasks

Track A (serial): 1 → 2 → 4. Track B: 3 (independent). Track C: 5 after 2. Task 6 last.

1. [task-1](2026-12-02-lane-claims-cover-their-work/task-1.md): `folderOwners`, one owner function; move
   `claimedChanges`, the take-out's `theirs`, `gate-foreign-owner` onto it.
2. [task-2](2026-12-02-lane-claims-cover-their-work/task-2.md): `parkLane` from the take-out; route the prerequisite
   wait, claim wait, cancel and `freeAwaitedClaims` through it.
3. [task-3](2026-12-02-lane-claims-cover-their-work/task-3.md): overlapping areas conflict.
4. [task-4](2026-12-02-lane-claims-cover-their-work/task-4.md): live-session yields hand off then park;
   `release_claim` and the migrations give-back keep claims over work.
5. [task-5](2026-12-02-lane-claims-cover-their-work/task-5.md): startup sweep parks unclaimed lane work; one card for
   unowned changed paths.
6. [task-6](2026-12-02-lane-claims-cover-their-work/task-6.md): measure on Ampsio before/after; docs.
