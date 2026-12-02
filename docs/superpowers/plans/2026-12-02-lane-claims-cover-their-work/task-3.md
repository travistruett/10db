# Task 3: owed parks, and every lane release goes through them

Read the plan index's Brief and Global Constraints first. Decision: the paragraph "A run owes a park".

## Files

- New `apps/daemon/src/scheduler/owed-park.ts`; `scheduler/scheduler.ts` (`freeAwaitedClaims`,
  `freeFailedLaneClaims` removed, a park sweep after `launchAndRecord`).
- `apps/daemon/src/delivery/kept-work-start.ts` (`KeptWorkGate` per task).
- `apps/daemon/src/runner/runner.ts`: `parkedOnPrerequisite`, `parkedOnClaim`, `cancelNow`.
- `apps/daemon/src/runner/lane-park.ts`: FAILED subscription, `releaseReplacedLaneRun`, `releaseFailedLaneClaims`
  removed, with their import and call in `apps/daemon/src/daemon/services.ts` (the start-time release) and their
  exports in `apps/daemon/src/runner/index.ts`. Task 4's take-over replaces the start-time release; 3 and 4 ship in
  one pull request.
- `apps/daemon/src/mcp/claim-wait.ts` (`tryAcquire`: no take from a lane holder).
- `apps/daemon/src/daemon/start.ts` wiring.

## Interfaces (quoted from the index)

```ts
export function owedPark(
  db: DbReader,
  row: WorkstreamRow,
  isRunning: (id: WorkstreamId) => boolean,
  needed: ReadonlyMap<WorkstreamId, readonly NeededClaim[]>,
): OwedPark | null;
export interface KeptWorkGate {
  ready(run: Pick<WorkstreamDto, 'id' | 'taskId'>): boolean;
  parking(run: Pick<WorkstreamDto, 'id' | 'taskId'>): (() => void) | null;
  isParking(taskId: TaskId): boolean;
}
export function parkLane(
  ctx: ParkContext,
  id: WorkstreamId,
  owed: (row: WorkstreamRow) => OwedPark | null,
  signal: AbortSignal,
): Promise<ParkOutcome>;
```

`owedPark`'s rules are in the index under Interfaces; implement them in that order (Failed and Cancelled before
the `verify` exemption, which applies to Queued and PausedLimit only).

## Behaviour (index table "where a lane run lets go", every row marked owes or removed)

- `parkedOnPrerequisite`, `parkedOnClaim`: a lane run's write keeps its claims (no `releaseClaims`); non-lane runs
  release as today.
- `cancelNow` stays synchronous: for a lane run, Cancelled without `releaseClaims`.
- Sweep, once per tick after launches: `needed` = holders named by `awaitedClaims()` and by this tick's queued-run
  claim conflicts; candidates = lane runs holding active claims (one query). For each with `owedPark` non-null, not
  parking, and not held within the last `PARK_RETRY_MS` (5 min, in memory): `gate.parking(run)`, then
  `parkLane(ctx, id, (row) => owedPark(db, row, runner.isRunning, latestNeeds()), signal)` in the background, where
  `latestNeeds()` returns the needs map of the newest tick (waiter, kind, name per holder); its end calls the release function and `onWorkQueued`. A `held` outcome stamps the
  retry time. At daemon start the map is empty, so every owed park runs on the first tick.
- `freeAwaitedClaims`: a lane holder is never released here (the sweep owes it `taken`); non-lane holders as today.
  A holder whose next action is `verify` or that is `Verifying` is skipped for both.
- `tryAcquire`'s take from a queued-behind holder skips lane holders; the waiter keeps waiting and the sweep parks the
  holder (`yield`), after which its poll acquires.
- Gate: `ready` is false while any run of the task is parking.

## Tests

- New real-pipeline regression (`createTestEngine`), the AMP-144 shape: lane A commits a file and an uncommitted one,
  then waits on a claim; lane B takes the area. Asserts A owed `claim_wait`, A's files are out of the folder and on its
  lane, kept work and claims recorded, B's step ends without a send-back, and A's restart puts both back. Value card:
  protects=a waiting lane's files never sit under another run's claim; fails_when=a release site skips the park;
  why_new=escaped bug (Ampsio 6f94f95c, AMP-144, 2026-12-02); no_claim=the live deadlock yield.
- Extend the existing cancel-a-lane test in `runner/runner.test.ts` ("cancels a lane … releasing the claims each
  time"): claims are released only after the park, and kept work is recorded.
- Update `scheduler.test.ts` "gives up the claims of a failed lane run a queued lane waits for…": the waiter launches
  after the failed run parks; a `held` park keeps the waiter waiting.
