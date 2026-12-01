# Task 7: re-read a loop run that landed unread

Read the index's Brief and Global Constraints first. Size: Core (it decides whether an issue can ever reach Done
after a missed read). Depends on task 6.

**Files:**

- `apps/daemon/src/runner/runner.ts`: `rereadAcceptance` on the `Runner` interface and in its implementation. It
  reuses `checkAcceptance`, `diffOfRanges`, `thisAttemptsReport`, `noteDeferredCriteria` and
  `raiseProductCallCard`.
- New `apps/daemon/src/linear/loop-reread.ts`: the hourly pass over loop runs that landed unread, and its notice.
- `apps/daemon/src/daemon/start.ts`: call the pass at daemon start and hourly, beside `settleLanded`.
- `apps/daemon/src/linear/AGENTS.md` and `apps/daemon/src/runner/AGENTS.md`.

**Implements, exactly:**

```ts
rereadAcceptance(id: WorkstreamId): Promise<RereadOutcome>;
export type RereadOutcome = 'read' | 'not_ready' | 'unreachable' | 'not_needed';
```

**Calls, exactly:**

```ts
export async function checkAcceptance(
  deps: { readonly judge: Judge; readonly floors: { readonly first: number; readonly second: number } },
  input: AcceptanceInput,
  signal: AbortSignal,
): Promise<AcceptanceRead | null>;
export function isLoopRun(db: DbReader, row: WorkstreamRow): boolean;
export function runLanded(db: DbReader, workstreamId: WorkstreamId): boolean;
export function settleLandedRuns(
  deps: LandedDeps,
  workstreamIds: readonly WorkstreamId[],
): { readonly steps: number; readonly followUps: number; readonly cards: number };
export function recentlyShippedRuns(db: DbReader, nowMs: number): WorkstreamId[];
export function linkHolderOf(db: DbReader, taskId: TaskId): TaskId | null;
export function queueIssueCheck(ctx: WriteContext, linkHolder: TaskId, reason: string): void;
```

**`rereadAcceptance(id)`.** It goes through these checks in order:

1. **`not_needed`** unless all of these hold: `isLoopRun`, `runLanded`, the task names a lane-provable criterion
   (as `isVerified` step 3 reads it), and the read is unusable. Unusable means the newest acceptance row is
   missing, is a send-back, or reads a provable criterion as unread.
2. **`not_ready`** when `judge.ready(JudgeDecision.Acceptance, { projectId })` is false.
3. **`unreachable`** when there is no base or no head. The base is `row.baseHead`. The head is the last of the
   newest evidence row's `commitShas`. It is also `unreachable` when git can't resolve either in the project's
   checkout (`checkoutOf`).
4. **Read.** Diff `base..head` with `diffOfRanges`, capped at `ACCEPTANCE_DIFF_CAP * 4` as `acceptanceAfter` does.
   Call `checkAcceptance` with the gate as the newest gate evidence's command and summary (blank when there is
   none). The report is `thisAttemptsReport` of the last Implement step. A null read is `not_ready`.
5. **Record.** In one write:
   - one `Acceptance` evidence row, with `sentBack: false`, `reviewFollows: false` and `tryIt: false`;
   - `noteDeferredCriteria`;
   - `raiseProductCallCard` when `productCalls` is non-empty.

   Return `read`.

The run's state never changes, since it is Done.

**The pass (`loop-reread.ts`).** For each id of `recentlyShippedRuns` (30 days), call `rereadAcceptance`.

- On `read`: `settleLandedRuns([id])`, then, in a write, `queueIssueCheck(linkHolderOf(task), 'reread:<run>')`
  (R1).
- On `not_ready` and `unreachable`: post the notice, with key `unread:<run>`, task-scoped, tone `info`.
  - Line: `10db couldn't read whether "<task>" meets its checks`.
  - The body says why: the judge is off or has no account, or the change's commits can no longer be read.
  - It also says that the Linear issue stays at review, and that 10db tries again every hour for 30 days from the
    landing (R2, R3, R4).
- One try per run per pass. The pass runs hourly, so the judge is asked at most once an hour per run.

**State-table rows:** U1, R1-R4.

**Tests.** None of its own. The rule that a run nobody read is not verified is in task 6's table test, and
`rereadAcceptance` reuses the read the acceptance pass already has. It is clicked through on a dev daemon with the
loop setting (Global Constraints): judge off, then on.

**Spec sections:** "1. Words" ("Verified"); "3.2 The loop's cards", "Run end states in the loop".
