# Lane claims cover their work in a shared folder

## Brief

**Size: Core** (claims, git, recovery). Decision:
`docs/architecture/decisions/2026-12-02-a-lane-holds-its-claims-while-its-work-is-in-the-folder.md`.

**What changes for you.** Every file belongs to one claim: its hazards, else the first area in your project's area
list that matches it. In Your folder, a run's files are in the folder only while that run holds the claims they
belong to. When a run fails, is cancelled, waits on a prerequisite or another task's claim, or has a claim another
task needs, 10db first moves its work onto its lane branch, puts its files back, records what to restore, and only
then lets the claims go; when the run starts again its work comes back.

**What it buys.** The whole class of shared-folder failures from 2026-12-01/02 ends: runs charged for files they never
wrote, take-outs that sweep another lane's files, gates that test or time out on another lane's work, a half-present
generated client taking `:8800` down. "Whose file is this?" has one answer, the same one the guard enforces.

**What could go wrong, and how we'd know.**
- A park that can't finish (folder on another branch, a git error) keeps the run's claims, so tasks needing them wait;
  one card says what to fix, and 10db retries every 5 minutes and at start. Measured: parks held per day.
- More waiting: a run holding `home` must also claim `src` to edit the 16 files both match. Measured on Ampsio before
  and after: claim waits per hour, park and put-back seconds, gate durations.
- A put-back that conflicts with a newer base is handled as today's Retry put-back, now after every wait.

**Calls you might disagree with.**
- Partition (your call, 2026-12-02). Settings' areas list says which earlier area owns an area's shared files.
- A waiting run's work leaves your folder, so `:8800` shows it only while the run runs. Edits you make by hand in a
  parked run's files go onto its lane with them.
- A run waiting on your answer keeps its claims and files (unchanged), so you can look at the work while answering.
- A failed run whose work can't leave the folder no longer gives its areas to a waiting task; the waiter waits until
  the folder is fixed. A new start of the same task takes them over.
- Cancel keeps the work on the lane as kept work; a new start of the task puts it back.

**Needed from you:** nothing; reply to approve.

## Global Constraints

- Lane runs only (`laneBranchOf(row) !== null`: Commit Directly, a gate, no batch, no pass) for parking and Hold.
  The partition (task 1) applies to every run's judge outside pass pages; batch worktrees and passes are otherwise
  unchanged.
- One rule, one module. `owningClaim` is the partition; the judge, `findClaimed`/`findStrays`, `claimedChanges`, the
  park, `foreignOwner` and the put-back filter call it or `folderOwners`. No caller keeps its own ownership rule.
  `pathsLanesCommitted` stays as a backstop (work left before this ships) in `claimedChanges` and the park.
- Pending parks are derived from database state (`owedPark`), never held only in memory. Memory holds only the parks
  in flight and the time of a held park's last attempt.
- Never park under a live session: `parkLane` re-reads the row inside its job and does nothing unless
  `currentSessionId === null`, `leaseOwner === null` and `owedPark` still names a reason; its release write checks the
  same again.
- A park's steps run in this order and each is idempotent: commit on lane, record kept work with claims, restore files,
  release. A park never clears or narrows kept work, and its recorded claims are the union of the task's existing kept
  claims and the parked paths' owning claims.
- Parking holds `folderHold.reserveGitWhenFree` and runs on the project's Cut job queue, like today's take-out. No
  Cut-queue job waits on a claim (pass open returns its waits; verified), so a park never waits on itself.
- Git per park is batched: one `hashOnDisk` and one `blobsAt` per commit for the whole path set, never one `ls-tree` per
  path. A park logs `lane park finished` with `reason`, `outcome`, `paths` and `durationMs`.
- Secret paths are never hashed, committed or put back; they are nobody's and never hold a claim.
- Tests: `.claude/rules/testing.md`. Each card names its tests; prove each red first; real git and SQLite; no mocks of
  our own code; every value card has all four fields.
- Comments and docs: `.claude/rules/code-style.md`. The card that changes a module updates its `AGENTS.md`.
- The migration (task 2, `tasks.kept_claims`) is generated last on the branch, after its final merge of `main`.

## Provider parity

Daemon-side git and claims, identical for Claude (plan, Bedrock, API key) and Codex lanes. The deadlock hand-off
(task 5) asks for `commit`, `write_handoff` and an ended turn, which both providers' lanes have; a session that does not
comply is stopped by the daemon on either provider.

## Interfaces

```ts
// guard/owning-claim.ts (task 1), exported from guard/index.ts
export type OwningClaim =
  | { readonly kind: 'hazards'; readonly names: readonly string[] }
  | { readonly kind: 'area'; readonly name: string }
  | { readonly kind: 'none' };
/** The partition: all hazards whose globs match `rel`, else the first area in project order that matches it. */
export function owningClaim(rel: string, project: Pick<ProjectDto, 'areas' | 'hazards'>): OwningClaim;
/** Whether `claims` hold what owns `rel` (every hazard of a `hazards` owner). False for `none`. */
export function holdsOwner(
  rel: string,
  project: Pick<ProjectDto, 'areas' | 'hazards'>,
  claims: readonly { readonly kind: ClaimKind; readonly name: string }[],
): boolean;

// delivery/folder-owners.ts (task 1), exported from delivery/index.ts. Database only, no git.
/** Each path's owner: the unfinished run in the project's own folder holding its owning claim, else null. */
export function folderOwners(
  db: DbReader,
  projectId: ProjectId,
  paths: readonly string[],
): ReadonlyMap<string, WorkstreamId | null>;

// packages/db store/tasks.ts (task 2)
export interface TaskKeptWork {
  readonly keptSha: string;
  readonly keptBaseSha: string;
  /** The claims that own the kept paths; a start asks for them. Empty for work kept before this column. */
  readonly claims: readonly { readonly kind: ClaimKind; readonly name: string }[];
}

// runner/lane-park.ts (task 2; replaces runner/lane-take-out.ts)
export const ParkReason = {
  Failed: 'failed',
  Cancelled: 'cancelled',
  Prerequisite: 'prerequisite',
  ClaimWait: 'claim_wait',
  Yield: 'yield',
  Taken: 'taken',
} as const;
export type ParkReason = (typeof ParkReason)[keyof typeof ParkReason];
export type ParkOutcome =
  | { readonly kind: 'kept'; readonly keptSha: string; readonly keptBaseSha: string; readonly secrets: readonly string[] }
  | { readonly kind: 'nothing' }
  | { readonly kind: 'landed' }
  /** Claims kept: the folder still holds the run's work. */
  | { readonly kind: 'held'; readonly cause: 'off_base' | 'changed' | 'git'; readonly detail: string }
  /** The run no longer owes a park (started again, finished, taken over): nothing released. */
  | { readonly kind: 'not_owed' };
export type ParkContext = Pick<DeliveryContext, 'state' | 'folderHold' | 'git' | 'jobs' | 'logger'>;
/** A claim a waiter needs from the holder: what `taken` releases it for and records with `recordTaken`. */
export interface NeededClaim {
  readonly waiter: WorkstreamId;
  readonly kind: ClaimKind;
  readonly name: string;
}
/** What a run owes: why, and for `taken` the waiters' claims. */
export interface OwedPark {
  readonly reason: ParkReason;
  readonly takenBy: readonly NeededClaim[];
}
/**
 * Parks `id` on the project's Cut queue; resolves once claims are released or kept. `owed` is asked at the job's
 * start and again inside the release write; the caller closes it over what it knows (running runs, waiters' needs).
 */
export function parkLane(
  ctx: ParkContext,
  id: WorkstreamId,
  owed: (row: WorkstreamRow) => OwedPark | null,
  signal: AbortSignal,
): Promise<ParkOutcome>;

// scheduler/owed-park.ts (task 3). Database only.
/** What a lane run that is not running owes now, or null. `needed`: each holder's claims that waiters need. */
export function owedPark(
  db: DbReader,
  row: WorkstreamRow,
  isRunning: (id: WorkstreamId) => boolean,
  needed: ReadonlyMap<WorkstreamId, readonly NeededClaim[]>,
): OwedPark | null;

// delivery/kept-work-start.ts (task 3): the gate is per task.
export interface KeptWorkGate {
  ready(run: Pick<WorkstreamDto, 'id' | 'taskId'>): boolean; // false while a park of any run of the task is in flight
  parking(run: Pick<WorkstreamDto, 'id' | 'taskId'>): (() => void) | null; // null when one is already in flight
  isParking(taskId: TaskId): boolean;
}
```

`owedPark` rules, in order: not a lane run, `isRunning(row.id)` or no active claim → null. `Failed` → `failed` (any
run of the task, newest or not, whatever its next action). `Cancelled` → `cancelled` (whatever its next action). Any
other state but `Queued` or `PausedLimit` (`WaitingHuman`, `Verifying`, a live state) → null. Next action `verify` →
null. `Queued` with an open `dependencyWaits` → `prerequisite`; with `parkedClaims` → `claim_wait`; with
`queuedBehind` → `yield`. In `needed` → `taken`, with those claims. Else null. `takenBy` is `needed`'s entry for the
run under every reason (a failed holder's waiters get `recordTaken` too).

Same-task take-over: the scheduler's claim reads (`claimConflict` in the launch line, `endlessWait`,
`reportLongParks`) ignore a holder that is a Failed or Cancelled run of the asker's own task and is not parking; the
launch write releases that run's claims and acquires in one write, after its own conflict check passed, and throws to
roll back if `acquireClaims` refuses.

## State table: where a lane run lets go (design, not a test list)

| Where                                                     | Today                          | After                                             |
| --------------------------------------------------------- | ------------------------------ | ------------------------------------------------- |
| `parkedOnPrerequisite` (session ended, new dependency)    | Queued, releases, files stay   | Queued keeping claims; owes `prerequisite`        |
| `parkedOnClaim` (request_claim slice ran out)             | Queued, releases, files stay   | Queued keeping claims; owes `claim_wait`          |
| `cancelNow` (any cancel, ~12 callers, sync)               | Cancelled, releases            | lane: Cancelled keeping claims; owes `cancelled`  |
| `failIn` → FAILED                                         | keeps; take-out subscription   | keeps; owes `failed` (subscription removed)       |
| `freeAwaitedClaims` (running waiter, queued/paused holder)| releases, `recordTaken`        | lane holder: owes `taken`; record at release      |
| `tryAcquire` take from a queued-behind holder             | releases, `recordTaken`        | lane holder: not taken here; owes `taken`/`yield` |
| `breakDeadlock` / builder's deadlock answer (live yielder) | releases now, edits handed     | lane with folder work: hand off, queue, owes `yield` |
| `releaseFailedLaneClaims` (queued waiter, failed holder)  | releases, files may stay       | removed: waiter's need makes the park owed        |
| `releaseReplacedLaneRun` (new start of the task)          | releases, files may stay       | removed: new run takes them at launch             |
| Queued-behind requeue at run start (`queuedBehind`)       | requeues keeping claims        | checked before put-back; owes `yield`             |
| `yieldClaimsWhileWaiting` (waiting on a person)           | keeps over work, else releases | unchanged, on `folderOwners`                      |
| `markDone` after landing                                  | releases                       | unchanged (the gate sends back owned leftovers)   |
| `migrationsBaseFirst` / `migrationsFirst` give-back       | releases migrations            | unchanged: `take` returns `ready` without a batch |
| sendBack, gate retry, merge, usage limit, stall, recovery | keeps                          | keeps; parked only if owed                        |

## State table: park steps × interrupting events (design, not a test list)

Steps: **S0** owed, not started · **S1** queued for the Cut turn / git hold · **S2** committed on lane · **S3** kept
work and claims recorded · **S4** files restored · **S5** released.

| Event                               | S0                                   | S1                                  | S2–S4 (job running)                                   |
| ----------------------------------- | ------------------------------------ | ----------------------------------- | ----------------------------------------------------- |
| Retry / message requeues the run    | no longer owed; launches with files  | launch waits (gate); job `not_owed` | launch waits; job finishes, `not_owed` at S5: claims kept, start puts back |
| New start of the task (new run)     | launch takes the old run's claims    | launch waits (gate per task)        | launch waits; then takes over (even after `held`), puts back |
| Cancel                              | owed `cancelled`                     | job parks, releases                 | job finishes, releases                                |
| Prerequisite lands / claim frees    | no longer owed; launches             | job `not_owed`                      | as Retry                                              |
| Second owed tick                    | —                                    | gate refuses a second (`parking` null) | same                                               |
| Restart or shutdown                 | owed again at first tick             | aborted; owed again                 | rerun: S2 commits nothing new, S3 rewrites the same, S4 restores what is left, S5 releases |
| Folder off the base                 | job `held` `off_base`, project card  | same                                | restore refused (`expect` blobs) → `held changed`; retry finds `off_base` |
| A file changes under the restore    | —                                    | —                                   | retried once in the job; still changed → `held changed` |
| A session starts for the run        | impossible: not owed while running   | job `not_owed`                      | launch waits on the gate                              |
| Builder takes the run over          | not owed (lease)                     | job `not_owed`                      | take-over waits on the gate, then puts kept work back as a start does |

## Tracks and tasks

One track, serial, one implementer per card: 1 → 2 → 3 → 4 → 5 → 6 → 7 (task 2 calls task 1's `folderOwners`). Tasks 3
and 4 ship in one pull request: task 3 removes the start-time release that task 4's take-over replaces.

1. [task-1](2026-12-02-lane-claims-cover-their-work/task-1.md): the partition (`owningClaim`) in the judge and the
   watcher; `folderOwners`; `claimedChanges` and `foreignOwner` on it.
2. [task-2](2026-12-02-lane-claims-cover-their-work/task-2.md): `parkLane` from the take-out; kept claims column.
3. [task-3](2026-12-02-lane-claims-cover-their-work/task-3.md): `owedPark`, the scheduler's park sweep, the release
   sites routed to it, the per-task gate.
4. [task-4](2026-12-02-lane-claims-cover-their-work/task-4.md): the start side: ask for kept claims, take over the
   task's old run's claims, put back only owned paths, queued-behind check first.
5. [task-5](2026-12-02-lane-claims-cover-their-work/task-5.md): a live session's deadlock yield hands off, with a
   deadline.
6. [task-6](2026-12-02-lane-claims-cover-their-work/task-6.md): what the builder sees: held-park card, unowned-files
   notice, owner in Settings and wait lines; e2e.
7. [task-7](2026-12-02-lane-claims-cover-their-work/task-7.md): measure on Ampsio; docs.
