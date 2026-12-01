# Task 4: the landed sweep

Read the index's Brief and Global Constraints first. Size: Core (it files tasks and raises the out-of-moves card
from the database, and runs again after every restart). Depends on tasks 1 and 3.

**Files:**

- New `apps/daemon/src/acceptance/landed.ts` and `apps/daemon/src/acceptance/unproven-card.ts`.
- Delete `apps/daemon/src/acceptance/try-it.ts` and `apps/daemon/src/acceptance/try-it.test.ts`. Also delete
  `criteriaOnlyBuilderCanCheck` from `card.ts`, since its only caller goes. `tryItStep` stays in `hands.ts`.
- `apps/daemon/src/acceptance/index.ts`: update the exports.
- `apps/daemon/src/daemon/start.ts`:
  - The Try it wiring becomes one `settleLanded(ids)` over `settleLandedRuns`, with the same four triggers:
    `batch.updated`, a run's Done, daemon start, and hourly. The wiring to replace is `tryItGh`,
    `pullIsInRunningBuild`, `tryIt`, `askToTryIt` and `askToTryItOfShippedBatches`. Drop the `githubPullIsIn` import
    if nothing else in the file uses it.
  - Add `fixUnproven` and `dropUnproven` where it builds `OutOfMovesMoves` for `createOutOfMovesAnswers` (around
    line 2076).
- `apps/daemon/src/inbox/out-of-moves-card.ts`: `OutOfMovesKind.Unproven`, its options, and its case in
  `createOutOfMovesAnswers`.
- `apps/daemon/src/inbox/service.ts`: the refusal for an Unproven card, placed before `deps.onFlagAnswer?.(current,
  answer)` (around line 1161).
- New `apps/daemon/src/acceptance/landed.test.ts`.
- `apps/daemon/src/acceptance/AGENTS.md` and `apps/daemon/src/inbox/AGENTS.md`: the sweep and the new kind.

**Implements, exactly:**

```ts
export const MAX_FIX_ROUNDS = 3;
export const LANDED_WINDOW_MS = 30 * 24 * 60 * 60_000;
export interface LandedDeps {
  readonly state: { readonly db: DbReader; write<T>(fn: (ctx: WriteContext) => T): T };
  readonly log: { warn(fields: Record<string, unknown>, message: string): void };
}
export function settleLandedRuns(
  deps: LandedDeps,
  workstreamIds: readonly WorkstreamId[],
): { readonly steps: number; readonly followUps: number; readonly cards: number };
export function recentlyShippedRuns(db: DbReader, nowMs: number): WorkstreamId[];
export function runLanded(db: DbReader, workstreamId: WorkstreamId): boolean;

/** One card per run and round, so a fix cancelled after Spend More Attempts raises a new one. */
export const unprovenCardKey = (workstreamId: WorkstreamId, round: number): string =>
  `unproven:${workstreamId}:${String(round)}`;
export function raiseUnprovenOutOfMoves(
  ctx: WriteContext,
  input: {
    readonly workstreamId: WorkstreamId;
    readonly projectId: ProjectId;
    readonly taskTitle: string;
    readonly criteria: readonly string[];
    readonly attempts: number;
    readonly why: 'rounds_spent' | 'fix_cancelled';
  },
): void;

export const OutOfMovesKind = { /* BUILT kinds */ Unproven: 'unproven' } as const;
export interface OutOfMovesMoves {
  /* BUILT members */
  fixUnproven(id: WorkstreamId, note: string | null): void;
  dropUnproven(id: WorkstreamId): void;
}
```

**Calls, exactly:**

```ts
export function addQaChecklistSteps(
  ctx: WriteContext,
  input: {
    readonly projectId: ProjectId;
    readonly goalId: GoalId | null;
    readonly taskId: TaskId;
    readonly workstreamId: WorkstreamId;
    readonly steps: readonly string[];
  },
): number;
export function setUnprovenFollowUp(
  ctx: WriteContext,
  input: { readonly taskId: TaskId; readonly sourceWorkstreamId: WorkstreamId; readonly round: number },
): void;
export function unprovenFollowUpOf(
  db: DbReader,
  sourceWorkstreamId: WorkstreamId,
): UnprovenFollowUp | null;
export function fixRoundOf(db: DbReader, taskId: TaskId): number;
export function followUpChainOf(db: DbReader, taskId: TaskId): TaskId[];
export function insertAcceptanceFollowUp(
  ctx: WriteContext,
  sourceId: TaskId,
  input: { readonly criteria: readonly string[]; readonly note: string },
): TaskDto;
export function dropTaskCriteria(ctx: WriteContext, id: TaskId, criteria: readonly string[]): void;
export function unprovenResults(
  results: readonly AcceptanceCriterionResult[],
  reviewFollows: boolean,
): AcceptanceCriterionResult[];
```

Also `acceptedCriteria`, `tryItStep`, `outOfMovesFields`, `hasCardByFoldKey` and `flagCard`, all BUILT.

**`runLanded`.** It is the BUILT rule from `try-it.ts`, `landed` plus the batch part of `owedTry`. A run has landed
when its batch shipped with its pull request merged, or shipped with no pull request made. A run with no batch has
landed when it is delivered in place and Done. There is no installed-build check.

**`settleLandedRuns`.** It takes one `state.write` per run, each in its own try/catch that logs and goes on. All
reads happen inside that write, so a repeat finds what the last one wrote (L6). For each run:

1. **Skip.** Skip any run that has not landed (L7). Also skip any run that has an Acceptance card that isn't a
   product-call card, whatever its state: it was handled under the old cards (L9).
2. **Checklist (L4).** Skip this step when `hasCardByFoldKey(project, 'try-it:<run>')` (L10). Otherwise, for each
   criterion the task names with `tryItStep(c) !== null`, call `addQaChecklistSteps` with the task's `goalId`, or
   null.
3. **Open criteria.** Read the newest acceptance row's `unprovenResults`. Keep only criteria the task still names
   and has not had accepted. When none are open, stop here (L1).
4. **A fix task was filed before** (`unprovenFollowUpOf(run)` set). When its `taskId` is null or that task is
   Cancelled, and `unprovenCardKey(run, row.round)` is free: `raiseUnprovenOutOfMoves` with `why: 'fix_cancelled'`
   (L11). Otherwise do nothing.
5. **None filed yet.** Let `round = fixRoundOf(task)`.
   - When `round < MAX_FIX_ROUNDS`: file `insertAcceptanceFollowUp(ctx, task, { criteria: open, note })`, with the
     note `Attempt <round + 1> of 3: 10db couldn't prove these after the last attempt landed.`, then
     `setUnprovenFollowUp` at `round + 1` (L2).
   - Otherwise, when `unprovenCardKey(run, round)` is free: `raiseUnprovenOutOfMoves` with `why: 'rounds_spent'`
     (L3).

The sweep never reads Linear. The fix task reports to its source's issue through the BUILT chain (`linearLinkOf`).

**`raiseUnprovenOutOfMoves`.**

- It uses `flagCard` as `inbox/failed-card.ts` does: `CardTier.Ask`, `decidedByBuilder(BuilderOwns.OutOfMoves)`,
  and fold key `unprovenCardKey(run, round)`, where `round` is the run's row's round, or `fixRoundOf(task)`
  when the run has no row.
- Detail: `outOfMovesFields({ kind: OutOfMovesKind.Unproven, more: 1, batchId: null, workstreamId: run })`. It
  targets the run.
- Title, for `rounds_spent`: `10db couldn't prove "<first check>" on <task> after <attempts> attempts`, plus " and
  N more" when there are several checks.
- Title, for `fix_cancelled`: `The fix for "<first check>" on <task> was cancelled`.
- The body lists each check with what was found.

**The answers (O1-O4).**

- Options: More, "Files one more fix task"; Change, "Files one fix task with your note"; Drop, "Takes these checks
  off the task".
- **The refusal comes first.** In `service.ts`, before `deps.onFlagAnswer`, refuse with `InboxAnswerRefused('Only
  the builder answers this card')`. It applies to an open Flag whose `OutOfMovesDetail` kind is Unproven, when
  `answerer !== Answerer.Builder`. A Flag is never delegable (`delegableKindOf` returns null), so no agent answer
  reaches the hook (O4).
- **No shared write.** The hook runs before the answer's write and has no `ctx`. So each move takes its own
  `state.write`, as the BUILT moves do.
- **`fixUnproven(id, note)`.** It reads the open criteria as step 3 does, and files a fix task with the note, or
  with the attempt line when there is none. Let `round` be the run's row's round, or `fixRoundOf(task)` when it has
  none. It calls `setUnprovenFollowUp` with the new task and `round + 1`. That inserts the row, or replaces the
  task and round of the row a cancelled fix left (X2), so it never hits the primary key. There is no limit check:
  only the builder's answer reaches it, so going past the limit is their call.
- **A second cancel (O5).** When the fix that More or Change filed is cancelled too, the run's row now holds the
  new round. So `unprovenCardKey(run, round)` is free again, and the sweep raises one new card.
- **`dropUnproven(id)`.** It calls `dropTaskCriteria` with those criteria on every task of
  `followUpChainOf(task)`.

Task 6 adds the loop's `queueIssueCheck` to `dropUnproven`.

**State-table rows:** L1-L11, O1-O5.

**Tests.** `landed.test.ts`, on real SQLite in a temp directory, through the real stores, with no mocks. One `it`:
`it('files a fix task per landed attempt, then one out-of-moves card, and repeats nothing')`.

- Seed a task with one criterion a lane can prove and one hands-only criterion. Give it a Done run delivered in
  place (`batchId` null), and an acceptance row with the first criterion not met and `sentBack: false`.
- Sweep: one checklist step and one fix task at round 2. Sweep again: nothing new.
- Land the fix task the same way and sweep: round 3. Land that one and sweep: one Unproven card, and no fourth
  task.
- A seeded run with an old acceptance card gets nothing (L9).
- Answer that card More as the builder, cancel the fix it files, and sweep: one new card (O5), and the hook never
  throws.
- An agent's Drop is refused. The builder's Drop takes the criterion off all three tasks.

Value card: `protects=at most two fix tasks per chain, one card, nothing twice after a restart or an upgrade;
fails_when=the sweep files duplicates, never stops, or re-files history; why_new=core: recovery and data written
by a sweep; no_claim=the Linear move`.

**Spec sections:** "3.1 Every project: acceptance and Try it", the bullets "Unproven" and "Try it"; "3.2 The loop's
cards", the Out of moves row.
