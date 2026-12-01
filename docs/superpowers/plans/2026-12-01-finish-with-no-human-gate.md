# Finish with no human gate (M1)

Size: Core (it changes how every task finishes, files follow-ups, and moves Linear issues to Done). Eight tasks
on two tracks, about 2,000 lines of code. Milestone M1 of
`docs/superpowers/specs/2026-12-01-a-linear-project-runs-to-done-design.md`, sections "3. Finish with no human gate
(M1, Core)", "3.1 Every project: acceptance and Try it" and "3.2 The loop's cards". It builds on #1197 (the agent
browser QA step) and changes nothing it built. Status: designed, not built. This pull request holds the plan only.

## Brief

**What changes for you, in every project.** Acceptance and Try it cards stop.

- A criterion 10db still can't prove after the run's rounds files a fix task when the change lands. A task plus two
  fix tasks is the limit; then you get one "Out of moves" card for it.
- A criterion about flakes, load or many CI runs, which a lane can't prove and you couldn't judge better either, is
  noted on the task as unproven, in Activity. It is never sent back and never asked.
- An unclear criterion is a card only when it needs your product call. Then it reaches you at once, worded as that
  call.
- Steps only you can try (a device, a sign-in, your Mac) go on a QA checklist: the goal's, on its page, or the
  project's, in Factory. You tick them when you like. Nothing waits on them.
- Acceptance and Try it cards already open stay answerable.

**In a loop project only.** A loop project is a 10db project that works one Linear project to Done.

- A verified task's issue moves to Done when its change merges to main.
- An issue with an unproven criterion stops at the review status until a fix task lands verified.
- Watchpoints set to Ask or Hold tell you in Activity and never hold a pull request. The judge's concern goes to
  the reviewer, who sends the work back.
- A no-gate loop project gets no Check card. A plan card comes only for a call the plan names as yours.
- Guardrail changes still wait for one Merge card.

These parts sleep until M2 lets you pick the loop project.

**What it buys.** You stop being asked questions a lane could answer, or that nobody can. Linear shows Done the
moment the work is really in.

**What could go wrong, and how we'd know.**
- *A broken change counts as verified.* Done in Linear needs all of these: the gate passed, every lane-provable
  criterion was read met, review approved, and QA agreed. Anything less moves the issue only to review. The daily
  Linear check repeats the move for a week after the task ends, so a missed one is caught.
- *Too many fix tasks.* At most two per chain, counted in the database. A third is the bug; Activity lists each one.
- *A real problem filed as unprovable.* Only the closed pattern table, or the judge saying "can't be judged, and you
  couldn't judge it better", puts a criterion there. Each one is a notice in Activity you can read.

**Calls you might disagree with.**
1. An unclear criterion that needs your call reuses the Acceptance card, declared as Product and Taste, rather than
   a new Question kind. Its answers already refuse an agent's Accept or Drop.
2. Fix rounds count along the follow-up chain everywhere. "Per issue" in the loop is the same chain in M1, since
   only M2's reopen can add a second chain to one issue.
3. Review and QA findings at their limit keep today's path: one follow-up, then the repeat-findings card. They are
   not folded into the three rounds, but the run isn't verified, so Linear waits.
4. A checklist step is added when the change lands. For 10db's own repository it no longer waits for the installed
   build.
5. In the loop, a plan with no plan review or no call list goes back to the planner within its rounds, then goes
   ahead. It never becomes a card.

**Needed from you.** Nothing.

## Global Constraints

- `.claude/rules/code-style.md` and `.claude/rules/testing.md` bind every task. Tests are only those a card names.
  Each commit that adds one carries its value card.
- **One integration branch,** `feat/m1-finish-no-human-gate`. Each task merges into it. One pull request to `main`
  carries the milestone.
- **One migration.** Task 1 adds two tables to `packages/db/src/schema.ts` and commits the generated migration.
  Before the pull request leaves draft, the coordinator merges `main`. If `main` gained a migration meanwhile, the
  coordinator deletes ours and runs `pnpm --filter @10db/db generate` again. Only one open pull request adds
  migrations at a time (root `AGENTS.md`).
- **Stored cards keep working.** Acceptance cards and Try it cards already in the database keep their answers
  (`applyAcceptanceAnswer`, `acceptedCriteria`, `InboxService.answer`'s refusals). Only their raisers go.
- **No limit moves.** Nothing here touches the sandbox, the judge on commands, the guardrail hold
  (`delivery/guardrail-hold.ts`), skipped-action cards or stray cards (spec "7. Hard limits and the trust line").
- **Nothing a run waits on is new.** A product-call card, an out-of-moves card and a checklist step are raised
  after the run moves on or after it lands.
- **Idempotent on restart.** The landed sweep runs at daemon start, hourly, on `batch.updated` and on a run's Done.
  Every write it makes is keyed: `qa_checklist_items` is unique on (workstream, step), `unproven_follow_ups` is
  unique on the source workstream, and the out-of-moves card has its own fold key.
- **Judge reads never throw and never hold a run.** A question with no answer leaves the criterion as the pattern
  table and the existing verdicts say.
- **Loop-only code asks `isLoopTask`** (task 6) and nothing else. Until M2 writes `linear-loop.<projectId>`, it is
  false everywhere.
- **Docs are part of done.** Each task updates the `AGENTS.md` beside the code it changes. Task 3 writes
  a new decision in `docs/architecture/decisions/`, `2026-12-01-acceptance-and-try-it-cards-stop.md` (calls 1, 3 and 4). Task 6 writes
  another, `2026-12-01-a-loop-issue-moves-to-done-on-a-verified-merge.md` (call 2 and the Done
  rule). Task 8 records call 5 in the first.
- **Words.** Card labels are Title Case. Bodies are sentence case and plain, and never say "criterion" when "check"
  reads better to the builder.

## Provider parity

| Part | Claude plan | Claude via Bedrock or API key | ChatGPT/Codex plan |
|---|---|---|---|
| Acceptance questions, including the two new ones (task 2) | Short session on the project's account (BUILT, #1004) | Decision account | Short Codex session |
| Pattern table, follow-ups, rounds, checklist, out-of-moves card (tasks 1, 3-5) | No model | same | same |
| Linear Done move (task 6) | Reporter session's `save_issue` through Linear's MCP (BUILT) | same | Through Codex's Linear MCP (BUILT) |
| Watchpoint read in the loop (task 7) | The judge's Ask read (BUILT) | same | same |
| QA step, the source of "QA agreed" (#1197) | As #1197 built | same | Same; where a lane has no browser, QA checks by reading and lists what it couldn't drive, and the run can still be verified |

The judge can be off or unavailable. Then the new questions go unasked, and the pattern table alone sets aside the
unprovable criteria. A criterion that would have been a product call is handled as unproven: it gets a fix task and,
at most, an out-of-moves card. Nothing asks the builder to change provider.

## Interfaces

BUILT means it exists today with this signature; NEW is added; CHANGED keeps its name with the change shown.

### `packages/contracts`

```ts
// src/deferred-proof.ts (CHANGED: a third kind; deferredProof keeps its signature)
export const DeferredProof = {
  PullRequestChecks: 'pull_request_checks',
  Later: 'later',
  /** NEW: flakes, load, many runs: no lane proves it and the builder at a desk could not judge it better. */
  Unprovable: 'unprovable',
} as const;
export function deferredProof(criterion: string): DeferredProof | null;

// src/acceptance.ts (CHANGED)
/** NEW: why a criterion is neither sent back nor counted unproven. */
export const CriterionStanding = { Unprovable: 'unprovable', ProductCall: 'product_call' } as const;
export type CriterionStanding = (typeof CriterionStanding)[keyof typeof CriterionStanding];
export const AcceptanceCriterionResult = z.object({
  criterion: z.string().min(1),
  verdict: z.enum(['met', 'not_met', 'unclear', 'unread']),
  note: z.string(),
  /** NEW; absent on rows stored before M1. */
  standing: z.enum(CriterionStanding).optional(),
});

// src/ids.ts (CHANGED): QaChecklistItem: idSchema(['qci'], 'QaChecklistItemId')
export const QaChecklistItemId = ID_SCHEMAS.QaChecklistItem;
export type QaChecklistItemId = IdOf<'QaChecklistItem'>;

// src/qa-checklist.ts (NEW)
export const QaChecklistItemDto = z.strictObject({
  id: QaChecklistItemId,
  projectId: ProjectId,
  goalId: GoalId.nullable(),
  taskId: TaskId,
  taskTitle: z.string(),
  step: z.string().min(1).max(2000),
  addedAt: z.iso.datetime(),
  doneAt: z.iso.datetime().nullable(),
});
export type QaChecklistItemDto = z.infer<typeof QaChecklistItemDto>;
/** The query of GET /projects/:projectId/qa-checklist: a goal's items, or with none the project's items in no goal. */
export const QaChecklistQuery = z.strictObject({ goalId: GoalId.optional() });
export const QaChecklistItemPatch = z.strictObject({ done: z.boolean() });

// src/linear-loop.ts (NEW)
/** `linear-loop.<projectId>` in app_settings: the Linear project this 10db project works to Done. M2 writes it. */
export const LinearLoop = z.strictObject({
  linearProjectId: z.string().min(1).max(200),
  name: z.string().min(1).max(200),
});
export type LinearLoop = z.infer<typeof LinearLoop>;
export const linearLoopKey = (projectId: ProjectId): string => `linear-loop.${projectId}`;
```

### `packages/db`

```ts
// src/schema.ts (NEW tables)
// qa_checklist_items: id (QaChecklistItemId, pk), project_id -> projects, goal_id -> goals (nullable),
//   task_id -> tasks, workstream_id -> workstreams, step text, created_at, done_at (nullable);
//   unique (workstream_id, step); index (project_id, goal_id).
// unproven_follow_ups: task_id (pk) -> tasks, source_workstream_id -> workstreams (unique),
//   round integer not null, created_at.

// src/store/qa-checklist.ts (NEW)
/** Adds the steps not already on the list for this run; returns how many it added. */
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
/** A goal's items, or (goalId null) the project's items in no goal; open first, then done, oldest first. */
export function listQaChecklist(
  db: DbReader,
  where: { readonly projectId: ProjectId; readonly goalId: GoalId | null },
): QaChecklistItemDto[];
/** Ticks or unticks one item; throws NotFoundError for an unknown id. */
export function setQaChecklistItemDone(
  ctx: WriteContext,
  id: QaChecklistItemId,
  done: boolean,
): QaChecklistItemDto;

// src/store/unproven-follow-ups.ts (NEW)
export function insertUnprovenFollowUp(
  ctx: WriteContext,
  input: { readonly taskId: TaskId; readonly sourceWorkstreamId: WorkstreamId; readonly round: number },
): void;
/** The fix task already filed for this run's unproven criteria, or null. */
export function unprovenFollowUpOf(db: DbReader, sourceWorkstreamId: WorkstreamId): TaskId | null;
/** Which attempt `taskId` is: 1 for a task no unproven follow-up row names, else its row's round. */
export function fixRoundOf(db: DbReader, taskId: TaskId): number;

// src/store/tasks.ts (BUILT, reused as is)
export function insertAcceptanceFollowUp(
  ctx: WriteContext,
  sourceId: TaskId,
  input: { readonly criteria: readonly string[]; readonly note: string },
): TaskDto;
export function dropTaskCriteria(ctx: WriteContext, id: TaskId, criteria: readonly string[]): void;
```

### `apps/daemon/src/acceptance`

```ts
// read.ts (CHANGED)
export function readAcceptance(input: {
  criteria: readonly string[];
  accepted: ReadonlySet<string>;
  first: Probabilities;
  second: Probabilities;
  judgeable: Probabilities;
  /** NEW: "could the builder at their desk judge it better than a lane?"; null when not asked. */
  desk: Probabilities;
  /** NEW: "does settling it need a product or taste call only the builder makes?"; null when not asked. */
  product: Probabilities;
  firstFloor: number;
  secondFloor: number;
}): AcceptanceCriterionResult[];
/** CHANGED: also leaves out hands-only criteria and any result with a `standing`. */
export function unprovenResults(
  results: readonly AcceptanceCriterionResult[],
  reviewFollows: boolean,
): AcceptanceCriterionResult[];
/** CHANGED: GoOnWithCard is renamed GoOnUnproven; no move raises a card. */
export const AcceptanceMove = {
  GoOn: 'go_on',
  SendBack: 'send_back',
  GoOnUnproven: 'go_on_unproven',
} as const;
export function acceptanceMove(input: {
  results: readonly AcceptanceCriterionResult[];
  reviewFollows: boolean;
  atLimit: boolean;
}): AcceptanceMove;
/** NEW: the results whose standing is ProductCall. */
export function productCalls(
  results: readonly AcceptanceCriterionResult[],
): AcceptanceCriterionResult[];

// ask.ts (BUILT signature; CHANGED: the second call adds desk_<n> and product_<n>)
export async function checkAcceptance(
  deps: { readonly judge: Judge; readonly floors: { readonly first: number; readonly second: number } },
  input: AcceptanceInput,
  signal: AbortSignal,
): Promise<AcceptanceRead | null>;

// card.ts
// REMOVED: raiseAcceptanceCard, criteriaOnlyBuilderCanCheck.
/** NEW: the one card for criteria that need the builder's product call; updates the run's live one. */
export function raiseProductCallCard(
  ctx: WriteContext,
  input: {
    readonly workstreamId: WorkstreamId;
    readonly projectId: ProjectId;
    readonly taskTitle: string;
    readonly calls: readonly AcceptanceCriterionResult[];
  },
): InboxItemDto | null;
/** BUILT signature; CHANGED: also notes an Unprovable criterion, by pattern or by standing. */
export function noteDeferredCriteria(
  ctx: WriteContext,
  input: { projectId: ProjectId; taskId: TaskId; taskTitle: string; results: readonly AcceptanceCriterionResult[] },
): void;

// verified.ts (NEW)
/**
 * Pure: whether a finished run is verified (spec "1. Words"). The latest gate passed or the project has none; no
 * step shipped at its limit; the newest acceptance row, read against the task's criteria now and the builder's
 * accepted ones, leaves nothing unproven. No acceptance row counts as nothing unproven.
 */
export function isVerified(input: {
  readonly criteria: readonly string[];
  readonly accepted: ReadonlySet<string>;
  readonly steps: readonly WorkstreamStep[];
  readonly evidence: readonly EvidenceDto[];
}): boolean;
export function runVerified(db: DbReader, workstreamId: WorkstreamId): boolean;

// landed.ts (NEW; replaces try-it.ts, which is deleted)
export const MAX_FIX_ROUNDS = 3;
export const LANDED_WINDOW_MS = 30 * 24 * 60 * 60_000;
export interface LandedDeps {
  readonly state: { readonly db: DbReader; write<T>(fn: (ctx: WriteContext) => T): T };
  readonly log: { warn(fields: Record<string, unknown>, message: string): void };
}
/** For each run whose change landed: its checklist steps, then its fix task or its out-of-moves card. */
export function settleLandedRuns(
  deps: LandedDeps,
  workstreamIds: readonly WorkstreamId[],
): { readonly steps: number; readonly followUps: number; readonly cards: number };
/** Moved from try-it.ts unchanged, with LANDED_WINDOW_MS. */
export function recentlyShippedRuns(db: DbReader, nowMs: number): WorkstreamId[];

// unproven-card.ts (NEW)
export const unprovenCardKey = (workstreamId: WorkstreamId): string => `unproven:${workstreamId}`;
export function raiseUnprovenOutOfMoves(
  ctx: WriteContext,
  input: {
    readonly workstreamId: WorkstreamId;
    readonly projectId: ProjectId;
    readonly taskTitle: string;
    readonly criteria: readonly string[];
    readonly attempts: number;
  },
): void;
```

### `apps/daemon/src/inbox/out-of-moves-card.ts` (CHANGED)

```ts
export const OutOfMovesKind = { /* BUILT kinds */ Unproven: 'unproven' } as const; // NEW kind
export interface OutOfMovesMoves {
  /* BUILT members */
  /** NEW: files one more fix task for the run's unproven criteria, with the note when given. */
  fixUnproven(id: WorkstreamId, note: string | null): void;
  /** NEW: takes the run's unproven criteria off its task. Only the builder's answer reaches it. */
  dropUnproven(id: WorkstreamId): void;
}
```

### `apps/daemon/src/linear`

```ts
// loop.ts (NEW)
export function loopOf(db: DbReader, projectId: ProjectId): LinearLoop | null;
/** The task's project has a loop, and the task or its follow-up chain holds a Linear link (`linearLinkOf`). */
export function isLoopTask(db: DbReader, taskId: TaskId): boolean;
/** The task's newest Done run is verified (`runVerified`) and its landing was not a side branch. */
export function landedVerified(db: DbReader, taskId: TaskId): boolean;

// reporter-status.ts (CHANGED)
/** NEW, pure: the team's Done status: the first completed status by position; with no positions, the one named
 * "Done" (any case), else the only completed one; else null. */
export function doneStatus(statuses: readonly LinearTeamStatus[]): LinearTeamStatus | null;
/** NEW, pure: the loop's step for a landing. Verified: the Done status (a null state when none can be named).
 * Not verified: the convention's review step, or undefined for the default review move. */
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
  /** NEW: the loop owns the issue: a person's move to another started status does not stop 10db. */
  readonly ownsStarted?: boolean;
}): StatusMove | null;
```

### `apps/daemon/src/watchpoints/loop.ts` (NEW)

```ts
/** Every hit's snapshot loudness becomes show and every read's `acted` false: no Look card, no hold. */
export function quietForLoop(detail: WatchpointDetail): WatchpointDetail;
/** Why a Review must follow a loop run whose change hit an Ask or Hold watchpoint; null when none did. */
export function loopReviewReason(detail: WatchpointDetail | null): string | null;
```

### `apps/daemon/src/runner/plan-approval.ts` (CHANGED)

```ts
export type PlanGate =
  | { readonly kind: 'ahead' }
  | { readonly kind: 'card'; readonly reason: string; readonly owns: BuilderOwns }
  /** NEW: the loop sends a plan with doubt back to its planner. */
  | { readonly kind: 'replan'; readonly reason: string };
export function planGate(
  steps: readonly WorkstreamStep[],
  to: number,
  asking: boolean,
  /** NEW: set for a loop task; `asking` is then ignored. */
  loop?: { readonly replansLeft: boolean },
): PlanGate;
```

### HTTP (`apps/daemon/src/api/app.ts`, `api/auth-matrix.ts`)

- NEW `GET /projects/:projectId/qa-checklist?goalId=` → `QaChecklistItemDto[]` (query `QaChecklistQuery`).
- NEW `PATCH /qa-checklist/:itemId` (body `QaChecklistItemPatch`) → `QaChecklistItemDto`. Both have the Board's
  credentials in the auth matrix.

## State table

Design, not a test list. "Round" is `fixRoundOf` of the run's task. "Lands" means the batch shipped with its pull
request merged, or the run was delivered in place and is Done (the rule `try-it.ts` `landed` has today).

### A criterion at the acceptance pass (every project)

| # | The pass reads | What happens |
|---|---|---|
| C1 | met, or accepted on a card | Nothing (BUILT) |
| C2 | unread | Never holds the run; not unproven (BUILT) |
| C3 | unclear, a Review follows, not hands-only | The Review reads it (BUILT) |
| C4 | not met, or unclear with no Review; rounds left | Sent back to the build session (BUILT) |
| C5 | as C4, at the round limit | The run goes on with no card; recorded on the acceptance row (`sentBack: false`) |
| C6 | matches `DeferredProof.Unprovable` | Notice "Recorded as unproven"; never sent back, never asked, not counted against verified |
| C7 | unclear, can't be judged from the change, and the desk question reads no | `standing: unprovable`; as C6 |
| C8 | unclear, and the product question reads yes | `standing: product_call`; one product-call card at once (unless C4 sends the run back first); never sent back |
| C9 | hands-only (`proofNeedsHands`) | Never sent back, never a card; a checklist step when the change lands (L4) |
| C10 | pull request checks or later (BUILT kinds) | Its BUILT notice; as today |
| C11 | the judge is off or gave no answer to the new questions | No standing; C6 by pattern still holds; C7 and C8 fall to C4 and C5 |

### When a run's change lands (the landed sweep, every project)

| # | The run | What happens |
|---|---|---|
| L1 | verified | Nothing filed (loop: G7) |
| L2 | C5 criteria open, round < 3 | One fix task (`insertAcceptanceFollowUp`, note naming the attempt), row `round + 1` |
| L3 | C5 criteria open, round 3 | One out-of-moves card (kind Unproven), "10db couldn't prove <check> on <task> after 3 attempts" |
| L4 | has hands-only criteria the task still names | One checklist step each (`tryItStep`): the task's goal's list, else the project's |
| L5 | a step at its limit shipped (`shippedAtLimit`) | Not verified; its BUILT retry-limit follow-up; no unproven fix task unless C5 also holds |
| L6 | the sweep runs again (start, hourly, event) | Nothing new: the unique keys and the card's fold key |
| L7 | failed or cancelled; never landed | Nothing filed |
| L8 | the product-call card was answered Send Back | `applyAcceptanceAnswer` files its follow-up (BUILT); it is not an unproven round |

### The out-of-moves card (kind Unproven)

| # | Answer | Effect |
|---|---|---|
| O1 | Spend More Attempts | `fixUnproven(id, null)`: one more fix task, round + 1 |
| O2 | Change the Task (a note is needed, BUILT) | `fixUnproven(id, note)` |
| O3 | Drop It, by the builder or an agent acting for them | `dropUnproven(id)`: the criteria come off the task; in the loop the daily check (`reconcile.ts`, BUILT) then moves the issue to Done within its week |
| O4 | Drop It by any other answerer | Refused (`InboxAnswerRefused`), as an acceptance card's Drop is |

### In the loop only

| # | Event | What happens |
|---|---|---|
| G1 | A change hits an Ask or Hold watchpoint | One Show notice; a Review is forced (`loopReviewReason`) and its brief carries the judge's read; no Look card, no hold, no read-disagreement card |
| G2 | A reviewer's ⚠ on a watched file at the round limit | No `raiseWarnedLookCard`; the BUILT retry-limit follow-up holds the findings |
| G3 | A change touches a guardrail path | The BUILT Merge card and hold, unchanged; the issue waits at the review status |
| G4 | A no-gate loop task's last step ends | The acceptance pass runs; C4 sends back; otherwise it lands as Check's Land would, with no Check card |
| G5 | Its plan names a call of the builder's | The plan card, worded as that call (BUILT) |
| G6 | Its plan has doubt (no plan, no call list, no approving plan review) | Back to the Plan step with the doubt as its note, within `reviewRounds`; then it goes ahead |
| G7 | It lands verified, on the base branch | The issue moves to the team's Done status |
| G8 | It lands not verified | The issue moves to the review status only |
| G9 | A person moved the issue to another started status since 10db's last set | 10db still moves it (`ownsStarted`) |
| G10 | The issue is in a completed or canceled type | Left alone (BUILT, `MOVABLE`) |
| G11 | The team's Done can't be named (`doneStatus` null) | Nothing moves, and the task's Linear tab shows the landing recorded with no status set |

## Tracks

- **Track A, every project:** 1 → 2 → 3 → 4 → 5.
- **Track B, the loop:** 6 → 7 → 8. Task 6 reads `runVerified`, so it starts once task 4 has merged into the
  integration branch, or once task 2 has if it takes `verified.ts` with it (its card says how). From there the
  tracks run side by side, one implementer each. Tasks 7 and 8 both edit `runner.ts`, in different functions, so
  they run one after the other, and task 3 (also `runner.ts`) merges before either starts.

## Tasks

1. **Contracts, tables and stores.** The unprovable pattern table, `standing`, the checklist and loop shapes, the
   two tables, their stores and the migration. Card: `task-1.md`.
2. **The acceptance read.** Two new questions in the second call, `standing`, and the new unproven rule.
   Card: `task-2.md`.
3. **No acceptance card at the gate.** The runner's move, the product-call card and the unprovable notice.
   Card: `task-3.md`.
4. **The landed sweep.** Checklist steps, fix tasks with rounds, and the Unproven out-of-moves card. It replaces the
   Try it sweep. Card: `task-4.md`.
5. **The QA checklist you see.** The routes, the goal page and Factory, the product-call card's words, and the e2e.
   Card: `task-5.md`.
6. **The loop and Linear Done.** `isLoopTask`, verified, and the Done move. Card: `task-6.md`.
7. **Quiet watchpoints in the loop.** Card: `task-7.md`.
8. **The loop's plan and check gates.** Card: `task-8.md`.
