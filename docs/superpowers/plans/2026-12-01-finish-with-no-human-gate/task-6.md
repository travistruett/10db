# Task 6: the loop and Linear Done

Read the index's Brief and Global Constraints first. Size: Core (it decides when an issue is called Done). Depends
on tasks 1-4.

**Files:**

- New `apps/daemon/src/acceptance/verified.ts`: `isVerified`, `runVerified`, `ChainTask` and `chainVerified`.
  It is exported from the module entry.
- New `apps/daemon/src/linear/loop.ts`: `isLoopRun`, `isLoopTask`, `linkHolderOf`, `issueVerified` and
  `queueIssueCheck`.
- `apps/daemon/src/linear/reporter-status.ts`: `doneStatus`, `loopLandedStep`, and `ownsStarted` in
  `pickStatusMove`. `moveText` says "moves to <Done>" for a verified loop landing.
- `apps/daemon/src/linear/reporter.ts`: `statusMoveOf` (around line 1149), and the `noteSteers` and `loop` values
  where a run is opened (around line 1415).
- `apps/daemon/src/linear/reporter-guard.ts`: `ReporterRun.loop`, and the `save_issue` state check (around line
  151).
- `apps/daemon/src/linear/reporter-brief.ts`: for a loop task, the brief must not say the note steers status.
  - The rule list (around line 227) drops "The builder's note, when it steers status, overrides these defaults".
    It also drops "Set no completed-type status unless the project note or the project's convention says so". In
    their place goes: "In this project 10db owns the issue's status until Done. The builder's note does not change
    it. Make only the `save_issue` 10db answers, which may set a completed status."
  - The note block (around line 311) is introduced as "The builder's note on how to update Linear (it does not
    steer status in this project)".
  - `readReporterFacts` carries `loop: boolean` for this; it is pure from there.
- `apps/daemon/src/linear/reconcile.ts`: the per-task loop in `createLinearReconciler` (around lines 165-190).
- `apps/daemon/src/daemon/start.ts`:
  - after a product-call card is answered Accept or Drop (the `onAcceptanceAnswer` hook), call `queueIssueCheck`
    for a loop task;
  - in `dropUnproven`, the same.
- New `apps/daemon/src/acceptance/verified.test.ts`. Extend `apps/daemon/src/linear/reporter-status.test.ts`,
  `reporter-guard.test.ts` and `reporter.test.ts`.
- `apps/daemon/src/linear/AGENTS.md` and `apps/daemon/src/acceptance/AGENTS.md`.
- A new decision, `2026-12-01-a-loop-issue-moves-to-done-on-a-verified-merge.md`, in `docs/architecture/decisions/`,
  for calls 2 and 6 and the Done rule.

**Implements, exactly:**

```ts
export function isVerified(input: {
  readonly criteria: readonly string[];
  readonly accepted: ReadonlySet<string>;
  readonly steps: readonly WorkstreamStep[];
  readonly evidence: readonly EvidenceDto[];
}): boolean;
export function runVerified(db: DbReader, workstreamId: WorkstreamId): boolean;
export interface ChainTask {
  readonly status: TaskStatus;
  readonly landedAt: string | null;
  readonly verified: boolean;
  readonly followedBy: number;
}
export function chainVerified(chain: readonly ChainTask[]): boolean;

export function isLoopRun(db: DbReader, row: WorkstreamRow): boolean;
export function isLoopTask(db: DbReader, taskId: TaskId): boolean;
export function linkHolderOf(db: DbReader, taskId: TaskId): TaskId | null;
export function issueVerified(db: DbReader, linkHolder: TaskId): boolean;
export function queueIssueCheck(ctx: WriteContext, linkHolder: TaskId, reason: string): void;

export function doneStatus(statuses: readonly LinearTeamStatus[]): LinearTeamStatus | null;
export function loopLandedStep(input: {
  readonly verified: boolean;
  readonly statuses: readonly LinearTeamStatus[];
  readonly review: LinearStatusStep | undefined;
}): LinearStatusStep | undefined;
export function pickStatusMove(input: {
  readonly transition: LinearTransition;
  readonly step?: LinearStatusStep | undefined;
  readonly happenedAt: string;
  readonly current: TeamStatus;
  readonly statuses: readonly TeamStatus[];
  readonly lastSet: LastStatusSet | null;
  readonly runPick?: string | null;
  readonly ownsStarted?: boolean;
}): StatusMove | null;
export interface ReporterRun {
  /* BUILT members */
  readonly loop: boolean;
}
```

**Calls, exactly:**

```ts
export function projectLoop(db: DbReader, projectId: ProjectId): LinearLoop | null;
export function followUpChainOf(db: DbReader, taskId: TaskId): TaskId[];
export function runLanded(db: DbReader, workstreamId: WorkstreamId): boolean;
export function unprovenResults(
  results: readonly AcceptanceCriterionResult[],
  reviewFollows: boolean,
): AcceptanceCriterionResult[];
export function deferredProof(criterion: string): DeferredProof | null;
```

Also `linearLinkOf`, `acceptedCriteria`, `tryItStep`, `enqueueLinearPost` and `taskTransition`, all BUILT.

**`isVerified`** (pure). Read the inputs in this order. Any "no" makes it false.

1. The newest `Gate` evidence, when there is one, has exit code 0.
2. Every step whose role is Review or QA has `result?.verdict === Verdict.Approve`. A skipped step never enters a
   plan, so it is not there to fail. A review rejected at its limit keeps its Reject (B2): `stepsAdvanced`'s
   repeat-findings path returns the step unmarked, so `shippedAtLimit` is not read.
3. Let `provable` be the criteria with `tryItStep(c) === null` and `deferredProof(c) === null`. When it is empty,
   return true.
4. The newest `Acceptance` row exists and has `sentBack: false`. A send-back newest means the last pass wrote
   nothing, so it counts as unread (U1).
5. Every provable criterion not in `accepted` has a result in that row, and that result is not unread, not
   `product_call`, and not in `unprovenResults(row.criteria, row.reviewFollows ?? false)` (B1, B4). So an unclear
   criterion that a Review followed and read counts, since step 2 already needs that Review to approve (X1). A
   criterion that is not met, or unclear with no Review, is unproven and fails. `standing: unprovable` is set aside
   by `unprovenResults` itself.

**`runVerified`** reads the run's steps, its evidence, the task's criteria now, and `acceptedCriteria`.

**`chainVerified`** (pure). It is true when all of these hold:

- some task has `landedAt`;
- no task has status Open;
- the task with the newest `landedAt` is verified;
- every landed task that is not verified has `followedBy > 0`.

Cancelled tasks count for nothing else.

**`issueVerified`** builds a `ChainTask` for each id in `followUpChainOf(linkHolder)`. `landedAt` is the finish time
of the task's newest Done run when `runLanded` holds for it. It then calls `chainVerified`. A landing on a side
branch (`landing.kind === 'branch'`) counts as not landed (D5).

**The loop predicates.**

- `isLoopRun(db, row)`: `row.loop` and `linearLinkOf(db, row.taskId) !== null`.
- `isLoopTask(db, taskId)`: `projectLoop(db, task.projectId) !== null` and `linearLinkOf(db, taskId) !== null`.
- `linkHolderOf`: the task itself when it holds the link, else `linearLinkOf(...).followUpOf?.id`.
- A link to an issue of another Linear project counts. M2's sync owns membership; the decision file says so.

**`queueIssueCheck`.** `enqueueLinearPost` makes a `LinearEventKind.Reconcile` row for the link holder, due now. It
has detail `{ transition: 'landed' }` and dedupe key `loop-check:<taskId>:<reason>`. It goes through the reporter
like the daily check's rows.

**`statusMoveOf`.** For a post whose task `isLoopTask`:

- **Note steering doesn't apply.** Skip the `guard.noteSteers && step === undefined` return.
- **The person's-move check is lifted.** Pass `ownsStarted: true` to `pickStatusMove`. It skips the "builder
  moved it since our last set" return only when `current.type` is started (D6). `happenedAt` and `MOVABLE` (D7)
  are unchanged.
- **A landing goes to Done or to review.** For `LinearTransition.Landed`, the step is:

  ```ts
  loopLandedStep({
    verified: issueVerified(db, linkHolderOf(db, post.taskId)),
    statuses: read.statuses,
    review: convention?.review,
  })
  ```

  It replaces `convention?.landed`, and is computed after `read` is checked. This covers D1-D5, P1, U1 and D8.

**The guard (D9).** Where a run is opened (`noteSteers: …`, around line 1415), set `loop: isLoopTask(db, taskId)`.
In `reporter-guard.ts`, the state check becomes:

```ts
if ((run.loop || !run.noteSteers) && !run.pickedStatuses.has(state))
```

So a loop run can set no status but 10db's pick.

**The daily check (D10).** In `createLinearReconciler`, for a loop link holder:

- `told` is read over every task of `followUpChainOf(id)`, not only the link holder.
- `landed` is true when any chain task's landing was told.
- `transition` is Landed when no chain task is Open and some chain task is Done. Otherwise `taskTransition`, as
  BUILT.
- The `step === undefined && settings.note …` skip does not apply.

**`doneStatus`:**

1. The completed status with the lowest position.
2. With no positions: the completed status named "done" in any case.
3. Else: the only completed status.
4. Else (several unnamed): null.

**State-table rows:** D1-D10, P1, U1 (the Linear column), O3 (its issue check).

**Tests.**

- **New `verified.test.ts`.** One pure table test, `it('reads a run and an issue as verified only on a full
  read')`. This is the rule that decides Done (core).
  - `isVerified` rows:
    - all met;
    - no acceptance row with a provable criterion (false);
    - only hands-only criteria and no row (true);
    - newest row a send-back (false);
    - one unread (false);
    - a product call open (false);
    - the same accepted (true);
    - an unprovable standing (true);
    - unclear, a Review followed and approved (true);
    - unclear, no Review followed (false);
    - a Review whose last verdict is Reject (false);
    - a failed newest gate (false).
  - `chainVerified` rows:
    - one verified task (true);
    - an unverified landed task followed by a verified one (true);
    - an unverified one whose follow-up is cancelled (false);
    - an open follow-up (false).
  - Value card: `protects=an issue reaches Done only on a full read of a verified chain; fails_when=an unread,
    rejected, product-call or unfollowed run counts as verified; why_new=pure rule table that decides Done;
    no_claim=the reporter's write`.
- **Extend `reporter-status.test.ts`.** Rows for `doneStatus` (positioned; "Done" by name; one completed; two
  unnamed gives null), `ownsStarted` (moved by a person and still moved; a completed type is left alone), and
  `loopLandedStep`. The same commit's value card covers it.
- **Extend `reporter-guard.test.ts`.** One row: a loop run with a steering note is refused a state it did not pick.
- **Extend `reporter.test.ts`.** One wiring `it`, `it('moves a loop issue to Done on a verified landing and to
  review otherwise')`. It goes through the real store and `report_linear_post`:
  - the `next` for a verified Landed row sets the Done status;
  - one with an open product-call card sets the review status.

  Value card: `protects=the Done rule reaches Linear; fails_when=statusMoveOf skips the loop step or the chain;
  why_new=core: the one write that calls an issue Done; no_claim=Linear's own acceptance of the write`.

**Spec sections:** "3.2 The loop's cards", the paragraph "Linear Done (NEW, on BUILT moves)" and its "Ownership" and
"Unproven criterion" bullets; "Run end states in the loop"; the brief's "Builder's ruling (2026-12-01)". The review
ruling B4 (10db-da, under the builder's delegation) also applies: an open product call holds the issue at review,
never the run.
