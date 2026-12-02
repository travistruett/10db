# Task 2: the park operation

Read the plan index's Brief and Global Constraints first. Decision: "Park" and its last paragraph.

## Files

- `git mv apps/daemon/src/runner/lane-take-out.ts apps/daemon/src/runner/lane-park.ts`. This task keeps the FAILED
  subscription calling the new `parkLane` so behaviour stays whole between tasks; task 3 removes it.
- `packages/db/src/store/tasks.ts` (`TaskKeptWork`, `setTaskKeptWork`, `getTaskKeptWork`), `packages/db/src/schema`
  (`tasks.kept_claims`, JSON text, default `'[]'`), migration by `pnpm --filter @10db/db generate`, last on the branch.
- `apps/daemon/src/git` only if a batched `blobsAt(repo, commit, paths)` does not exist yet.

## Interfaces (quoted from the index)

```ts
export interface TaskKeptWork {
  readonly keptSha: string;
  readonly keptBaseSha: string;
  readonly claims: readonly { readonly kind: ClaimKind; readonly name: string }[];
}
export const ParkReason = { Failed: 'failed', Cancelled: 'cancelled', Prerequisite: 'prerequisite',
  ClaimWait: 'claim_wait', Yield: 'yield', Taken: 'taken' } as const;
export type ParkReason = (typeof ParkReason)[keyof typeof ParkReason];
export type ParkOutcome =
  | { readonly kind: 'kept'; readonly keptSha: string; readonly keptBaseSha: string; readonly secrets: readonly string[] }
  | { readonly kind: 'nothing' }
  | { readonly kind: 'landed' }
  | { readonly kind: 'held'; readonly cause: 'off_base' | 'changed' | 'git'; readonly detail: string }
  | { readonly kind: 'not_owed' };
export type ParkContext = Pick<DeliveryContext, 'state' | 'folderHold' | 'git' | 'jobs' | 'logger'>;
export interface NeededClaim {
  readonly waiter: WorkstreamId;
  readonly kind: ClaimKind;
  readonly name: string;
}
export interface OwedPark {
  readonly reason: ParkReason;
  readonly takenBy: readonly NeededClaim[];
}
export function parkLane(
  ctx: ParkContext,
  id: WorkstreamId,
  owed: (row: WorkstreamRow) => OwedPark | null,
  signal: AbortSignal,
): Promise<ParkOutcome>;
```

`parkLane` asks `owed(row)` at the job's start and again inside the S5 write. Until task 3 lands, the FAILED
subscription passes `(row) => row.state === 'FAILED' && activeClaims(db, row.id).length > 0 ? { reason: 'failed',
takenBy: [] } : null`.

## Behaviour (index tables: the steps S1–S5 and every event column)

- Job: the project's Cut queue, then `folderHold.reserveGitWhenFree`; `signal` aborts a wait (claims kept). Re-read the
  row: `owed(row)` null, a session or a lease → `not_owed`.
- Park set: changed paths `folderOwners` gives to the run, plus changed paths its lane commits changed that
  `folderOwners` gives to nobody, plus (backstop) changed paths whose bytes equal its own lane tip; less secrets (left,
  named in `secrets`), less `pathsLanesCommitted` of other tasks' unfinished lanes (backstop: when it removes a path the partition gives to
  this run, log it and name it in the notice as left in the folder). Empty set and no lane commits → `nothing`.
- S2: commit the paths whose on-disk blob differs from the lane tip (one `hashOnDisk`, one `blobsAt`), opId
  `kept-<id>-<updatedAt>` as today. The `landed` check also uses `blobsAt`.
- S3: one write records `setTaskKeptWork(taskId, { keptSha, keptBaseSha, claims })`, `claims` being the union of the
  task's existing kept claims and the owning claims of the parked paths (a start that put back only some paths leaves
  claims the rest still needs). If the task's existing kept sha is not an ancestor of the new tip (a put-back left files
  unmerged), first point `refs/10db/kept/<taskId>-<keptSha8>` at the old sha and name it in the notice; nothing is
  dropped.
- S4: `restoreFiles` with the hashed blobs as `expect`. Paths left because they changed: rerun S2–S4 once for them; still
  left → `held` `changed` (work recorded, claims kept).
- S5: one write, re-checking `owed(row)`, session and lease as at the start: release every active claim; for each
  entry of `takenBy`, `recordTaken({ from: id, to: waiter, claim })`; task notice or failed-card note as today, worded by reason (the run's kept work is on branch
  `<lane>`, and its next start puts it back). `held` writes no release; `not_owed` writes nothing at S5.
- Log `lane park finished` with `reason`, `outcome`, `paths`, `durationMs`.

## Tests

- New real-git + real-SQLite test (`runner/lane-park.test.ts`): park a lane run with one committed and one uncommitted
  owned file and one file another run owns; assert the lane holds both, kept work and claims are recorded, the files
  are at base, the other run's file is untouched, claims are released. Then cut a park short after S2 and after S3
  through an injected git whose `restoreFiles` or second call throws (a boundary, not a test-only export), rerun the
  park with the real git, and assert the same end.
  Value card: protects=a park never loses or strands work; fails_when=a crash between steps drops kept work or
  releases over files; why_new=recovery and git (core); no_claim=when parks are triggered.
- Move the existing take-out tests in `runner/runner.test.ts` to the new name; they stay green.
- Measure one park on a copy of Ampsio (`durationMs`, paths) and put the number in the PR body.
