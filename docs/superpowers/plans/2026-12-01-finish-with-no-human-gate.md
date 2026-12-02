# Finish with no human gate (M1)

Size: Core (it changes how every task finishes, files follow-ups, and moves Linear issues to Done). Nine tasks on two
tracks, about 2,500 lines of code. This is milestone M1 of
`docs/superpowers/specs/2026-12-01-a-linear-project-runs-to-done-design.md`, sections "3. Finish with no human gate
(M1, Core)", "3.1 Every project: acceptance and Try it" and "3.2 The loop's cards". It builds on #1197 (the agent
browser QA step) and changes nothing that pull request built. Status: designed, not built. Plan review rounds 1
and 2 answered. This pull request holds the plan only.

## Brief

**What changes for you, in every project.** Acceptance and Try it cards stop.

- A criterion 10db still can't prove after the run's rounds gets a fix task when the change lands. After a task
  and two fix tasks, you get one "Out of moves" card, which only you can answer.
- A criterion about flakes, load or many CI runs, which a lane can't prove and you couldn't judge better either,
  is noted on the task as unproven, in Activity. It is never sent back and never asked.
- An unclear criterion is a card only when it needs your product call. Then it reaches you at once, worded as
  that call. The work still lands.
- Steps only you can try (a device, a sign-in, your Mac) go on a QA checklist: the goal's, on its page, or the
  project's, in Factory. You tick them when you like. Nothing waits on them.
- Acceptance and Try it cards that are already open stay answerable.

**In a loop project only.** A loop project is a 10db project that works one Linear project to Done.

- An issue moves to Done when its latest task merges to main verified and nothing in its chain is still open.
- The issue stays at the review status in four cases: a criterion is unproven, a product call is still open, a
  review was rejected at its limit, or the check couldn't read the run. A read 10db couldn't make is tried again,
  hourly at first, then less often.
- Watchpoints set to Ask or Hold tell you in Activity and never hold a pull request. The judge's concern goes to
  the reviewer, who sends the work back.
- A no-gate loop project gets no Check card, unless its change touches a guardrail path and lands without a pull
  request. A plan card comes only for a call the plan names as yours.
- Guardrail changes still wait for one card: the Merge card on a pull request (as today), or the Check card when
  a no-gate loop run would land without one. M2 makes a loop project deliver by pull request, so in the loop
  every guardrail change gets its Merge card.

These parts sleep until M2 lets you pick the loop project. Until then a developer can turn them on by hand on a
dev daemon.

**What it buys.** You stop being asked questions a lane could answer, or that nobody can. Linear shows Done the
moment the work is really in.

**What could go wrong, and how we'd know.**

- *A broken change counts as verified.* Done needs all of these:
  - the gate passed;
  - every Review and QA step's last verdict approved;
  - an acceptance read that isn't a send-back read every lane-provable criterion as met.

  Anything less, including no read at all, keeps the issue at review. The rule has its own table test.
- *Too many fix tasks.* There are at most two per chain, counted in the database. A third one is a bug; Activity
  lists each.
- *A real problem filed as unprovable.* Only two things put a criterion there: the closed pattern table, or the
  judge saying "can't be judged from the change, and you couldn't judge it better". Each one is a notice in
  Activity.

**Calls you might disagree with.**

1. An unclear criterion that needs your call reuses the Acceptance card, declared as Product and Taste. Its
   answers already refuse an agent's Accept or Drop.
2. Fix rounds count along the follow-up chain everywhere. In M1, "per issue" in the loop is the same chain.
3. Review and QA findings at their limit keep today's path: one follow-up, then the repeat-findings card. The run
   isn't verified, so Linear waits.
4. A checklist step is added when the change lands. For 10db's own repository, it no longer waits for the
   installed build.
5. In the loop, a plan with no plan review or no call list goes back to the planner within its rounds, then goes
   ahead.
6. In the loop, a project's steering note no longer moves an issue's status. 10db owns it until Done.
7. A fix task you cancel brings back one Out of moves card; it is never filed again silently.

**Needed from you.** Nothing.

## Global Constraints

- `.claude/rules/code-style.md` and `.claude/rules/testing.md` bind every task. A task adds only the tests its
  card names. Each commit that adds a test carries its value card.
- **Typecheck holds after each task.** A task that renames or removes an export fixes every caller in the same
  task.
- **One integration branch,** `feat/m1-finish-no-human-gate`. Each task merges into it, and one pull request to
  `main` carries the milestone.
- **One migration.** Task 1 changes `packages/db/src/schema.ts` and commits the generated migration. Before the
  pull request leaves draft, the coordinator merges `main`. If `main` gained a migration meanwhile, the
  coordinator deletes ours and regenerates it (`pnpm --filter @10db/db generate`). Only one open pull request adds
  migrations at a time.
- **Stored cards keep working.** Acceptance and Try it cards already in the database keep their answers
  (`applyAcceptanceAnswer`, `acceptedCriteria`, the refusals in `InboxService.answer`). Only their raisers go.
- **No limit moves.** Nothing here touches:
  - the sandbox, or the judge on commands;
  - the guardrail hold at ship (`delivery/guardrail-hold.ts`);
  - skipped-action cards or stray cards.

  G6 covers one case only: a no-gate loop run whose change has `guardrailHits` and would land outside a pull
  request (a lane branch landed by `landThenDone`, or a run done in place). That run keeps its BUILT Check card.
  A change that ships a pull request gets the BUILT Merge card and hold at ship (G3).
- **For M2.** A loop project requires pull-request delivery, so every guardrail change in the loop gets its Merge
  card at ship. M2's project picker refuses, or switches, a project that delivers any other way. Until then, G6
  covers the gap.
- **Nothing a run waits on is new.** A product-call card, an out-of-moves card, a notice and a checklist step are
  all raised after the run moves on or lands.
- **Idempotent on restart.** The landed sweep repeats every read inside its write. Each write is keyed:
  - checklist steps are unique on (workstream, step);
  - an unproven follow-up is keyed by its source workstream;
  - each card has its own fold key;
  - each notice has its own key.
- **Judge reads never throw and never hold a run.**
- **"Loop" means two predicates and nothing else.**
  - `isLoopRun(db, row)` is for runner decisions. It reads `workstreams.loop`, stamped once when the run is
    created.
  - `isLoopTask(db, taskId)` is for Linear moves, and reads the setting live.

  Until M2 writes `linear-loop.<projectId>`, both are false.
- **Exercising the loop before M2.** On a dev daemon, stop the daemon and run `sqlite3 <data dir>/10db.db "insert
  into app_settings (key, value, updated_at) values ('linear-loop.<projectId>', '{\"linearProjectId\":\"x\",\"name\":\"x\"}', datetime('now'))"`.
  Then start it, and link a task to a test Linear issue. Tasks 6-9 are clicked through this way before review.
- **Docs are part of done.** Each task updates the `AGENTS.md` beside the code it changes, and two tasks add
  decision files in `docs/architecture/decisions/`:
  - task 3 adds `2026-12-01-acceptance-and-try-it-cards-stop.md`, for calls 1, 3, 4 and 7;
  - task 6 adds `2026-12-01-a-loop-issue-moves-to-done-on-a-verified-merge.md`, for calls 2 and 6 and the Done
    rule;
  - task 9 adds call 5 to the first.
- **Words.** Card labels are Title Case. Bodies are sentence case and plain, and say "check" where "criterion"
  reads stiffly to the builder.

## Provider parity

| Part | Claude plan | Claude via Bedrock or API key | ChatGPT/Codex plan |
|---|---|---|---|
| Acceptance questions and the loop's re-read (tasks 2, 7) | Short session on the project's account (BUILT, #1004) | Decision account | Short Codex session |
| Pattern table, rounds, checklist, cards (tasks 1, 3-5) | No model | same | same |
| Linear Done move and the guard (task 6) | Reporter session's `save_issue` through Linear's MCP (BUILT) | same | Through Codex's Linear MCP (BUILT) |
| Watchpoint read in the loop (task 8) | The judge's Ask read (BUILT) | same | same |
| QA step, where "QA agreed" comes from (#1197) | As built | same | Same; a lane with no browser checks by reading |

The judge can be off or have no account:

- The pattern table alone sets aside unprovable criteria.
- A criterion that would have been a product call is handled as unproven.
- In the loop, a run nobody read stays at review and is tried again with back-off (task 7). Activity says why.

Nothing asks the builder to change provider.

## Interfaces

BUILT means it exists today with this signature; NEW is added; CHANGED keeps its name with the change shown. Cards
quote these exactly.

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

// src/ids.ts (CHANGED): ID_SCHEMAS gains QaChecklistItem: idSchema(['qci'], 'QaChecklistItemId'), ID_PREFIX 'qci'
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
// src/schema.ts (NEW tables, one NEW column)
// qa_checklist_items: id text pk (QaChecklistItemId); project_id -> projects ON DELETE CASCADE;
//   goal_id -> goals ON DELETE SET NULL (nullable); task_id -> tasks ON DELETE CASCADE;
//   workstream_id -> workstreams ON DELETE CASCADE; step text; created_at; done_at (nullable);
//   unique (workstream_id, step); index (project_id, goal_id).
// unproven_follow_ups: source_workstream_id text pk -> workstreams ON DELETE CASCADE;
//   task_id -> tasks ON DELETE SET NULL (nullable; null once the fix task's row is gone); round integer not null;
//   created_at.
// workstreams.loop integer (boolean) not null default false: the project had a loop when the run was created.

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
export interface UnprovenFollowUp {
  /** Null once the fix task's row is gone. */
  readonly taskId: TaskId | null;
  readonly round: number;
}
/** Inserts the run's row, or replaces its task and round (Spend More Attempts after a cancelled fix). */
export function setUnprovenFollowUp(
  ctx: WriteContext,
  input: { readonly taskId: TaskId; readonly sourceWorkstreamId: WorkstreamId; readonly round: number },
): void;
/** The fix task filed for this run's unproven criteria, or null when none was. */
export function unprovenFollowUpOf(
  db: DbReader,
  sourceWorkstreamId: WorkstreamId,
): UnprovenFollowUp | null;
/**
 * Which attempt `taskId` is, chain-wide: the higher of its own row's round (1 when none) and one more than the
 * unproven follow-up rows whose task is in its follow-up chain, so a chain holds at most two fix tasks.
 */
export function fixRoundOf(db: DbReader, taskId: TaskId): number;

// src/store/follow-up-chain.ts (NEW)
/**
 * Every task of the follow-up tree `taskId` is in, root first: up through `skipFollowUpSourceTask` and
 * `followUpSourceTask` (BUILT) to the root, then down every task whose `follow_up_of_task_id` or skip follow-up
 * source is one already listed.
 */
export function followUpChainOf(db: DbReader, taskId: TaskId): TaskId[];

// src/store/linear-loop.ts (NEW)
/** The project's loop setting, parsed with LinearLoop.safeParse; null when unset or unreadable. */
export function projectLoop(db: DbReader, projectId: ProjectId): LinearLoop | null;

// src/store/workstreams.ts (CHANGED): insertWorkstream stamps `loop: projectLoop(...) !== null`;
// WorkstreamRow and WorkstreamDto gain `readonly loop: boolean`.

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
// REMOVED in task 3: raiseAcceptanceCard. REMOVED in task 4: criteriaOnlyBuilderCanCheck (with try-it.ts).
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

// landed.ts (NEW in task 4; replaces try-it.ts, which is deleted)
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
/** NEW, moved from try-it.ts's `landed` and `owedTry`: whether the run's change is in (shipped and merged, or
 * delivered in place and Done). */
export function runLanded(db: DbReader, workstreamId: WorkstreamId): boolean;

// unproven-card.ts (NEW in task 4)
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
    /** Why no fix task runs now: the rounds are spent, or the builder cancelled the last one. */
    readonly why: 'rounds_spent' | 'fix_cancelled';
  },
): void;

// verified.ts (NEW in task 6)
/**
 * Pure: whether a finished run is verified (spec "1. Words"). False when the newest gate row failed; when any
 * Review or QA step's last result is not Approve; or, when the task names a lane-provable criterion (neither
 * hands-only nor deferred), when the newest acceptance row is missing or is a send-back, or when such a
 * criterion is missing from it, unread, a product call, or in `unprovenResults(results, row.reviewFollows ?? false)`.
 * An unclear criterion a Review read is not unproven; step 2 already needs that Review to approve. Accepted criteria
 * count as met.
 */
export function isVerified(input: {
  readonly criteria: readonly string[];
  readonly accepted: ReadonlySet<string>;
  readonly steps: readonly WorkstreamStep[];
  readonly evidence: readonly EvidenceDto[];
}): boolean;
export function runVerified(db: DbReader, workstreamId: WorkstreamId): boolean;
/** One task of an issue's follow-up chain, as `chainVerified` reads it. */
export interface ChainTask {
  readonly status: TaskStatus;
  /** When its newest run's change landed; null when it never did. */
  readonly landedAt: string | null;
  /** `runVerified` of that run; false when it never landed. */
  readonly verified: boolean;
  /** How many tasks of the chain follow it and are not cancelled. */
  readonly followedBy: number;
}
/**
 * Pure: an issue is verified when some task landed, no task is open, the newest landed task is verified, and
 * every landed task that is not verified has a follow-up that is not cancelled.
 */
export function chainVerified(chain: readonly ChainTask[]): boolean;
```

### `apps/daemon/src/inbox`

```ts
// out-of-moves-card.ts (CHANGED)
export const OutOfMovesKind = { /* BUILT kinds */ Unproven: 'unproven' } as const; // NEW kind
export interface OutOfMovesMoves {
  /* BUILT members */
  /** NEW: files one more fix task for the run's unproven criteria, with the note when given. Builder only. */
  fixUnproven(id: WorkstreamId, note: string | null): void;
  /** NEW: takes the run's unproven criteria off every task of its chain (`followUpChainOf`). Builder only. */
  dropUnproven(id: WorkstreamId): void;
}
// service.ts (CHANGED): before `deps.onFlagAnswer`, an open Flag whose detail parses as OutOfMovesDetail with kind
// Unproven refuses every answer whose answerer is not the builder (InboxAnswerRefused).
```

### `apps/daemon/src/linear`

```ts
// loop.ts (NEW in task 6)
/** The run was created in a loop project, and its task's chain holds a Linear link. For runner decisions. */
export function isLoopRun(db: DbReader, row: WorkstreamRow): boolean;
/** The task's project has a loop now, and its chain holds a Linear link (`linearLinkOf`). For Linear moves. */
export function isLoopTask(db: DbReader, taskId: TaskId): boolean;
/** The task holding the chain's Linear link: the task itself or `linearLinkOf(...).followUpOf`; null with none. */
export function linkHolderOf(db: DbReader, taskId: TaskId): TaskId | null;
/** `chainVerified` over `followUpChainOf(linkHolder)`, each task read with `runVerified`. */
export function issueVerified(db: DbReader, linkHolder: TaskId): boolean;
/** Queues one Reconcile row for the link holder now (dedupe key `loop-check:<taskId>:<reason>`), so its issue is
 * moved by the rule in `statusMoveOf` without waiting for the daily check. */
export function queueIssueCheck(ctx: WriteContext, linkHolder: TaskId, reason: string): void;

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

// reporter-guard.ts (CHANGED)
export interface ReporterRun {
  /* BUILT members */
  /** NEW: the run reports for a loop task: a steering note does not lift the status check. */
  readonly loop: boolean;
}
```

### `apps/daemon/src/runner`

```ts
// runner.ts (CHANGED, task 7): the Runner interface gains
/** Reads acceptance again for a loop run that landed with no usable read, from its own commits. */
rereadAcceptance(id: WorkstreamId): Promise<RereadOutcome>;
export type RereadOutcome = 'read' | 'not_ready' | 'unreachable' | 'not_needed';

// plan-approval.ts (CHANGED, task 9)
export type PlanGate =
  | { readonly kind: 'ahead' }
  | { readonly kind: 'card'; readonly reason: string; readonly owns: BuilderOwns }
  /** NEW: the loop sends a plan with doubt back to its planner. */
  | { readonly kind: 'replan'; readonly reason: string };
export function planGate(
  steps: readonly WorkstreamStep[],
  to: number,
  asking: boolean,
  /** NEW: set for a loop run; `asking` is then ignored. */
  loop?: { readonly replansLeft: boolean },
): PlanGate;
```

### `apps/daemon/src/watchpoints/loop.ts` (NEW, task 8)

```ts
/** Every hit's snapshot loudness becomes show and every read's `acted` false: no Look card, no hold. */
export function quietForLoop(detail: WatchpointDetail): WatchpointDetail;
/** Why a Review must follow a loop run whose change hit an Ask or Hold watchpoint; null when none did. */
export function loopReviewReason(detail: WatchpointDetail | null): string | null;
```

### HTTP (`apps/daemon/src/api/app.ts`, `api/auth-matrix.ts`, task 5)

- NEW `GET /projects/:projectId/qa-checklist?goalId=` → `QaChecklistItemDto[]` (query `QaChecklistQuery`).
- NEW `PATCH /qa-checklist/:itemId` (body `QaChecklistItemPatch`) → `QaChecklistItemDto`. Both take the Board's
  credentials.

## State table

These rows are design, not a test list. "Round" is `fixRoundOf` of the run's task. "Lands" is `runLanded`. The
"chain" is `followUpChainOf`.

### A criterion at the acceptance pass (every project)

| # | The pass reads | What happens |
|---|---|---|
| C1 | met, or accepted on a card | Nothing (BUILT) |
| C2 | unread | Never holds the run (BUILT); in the loop, see U1 |
| C3 | unclear, a Review follows, not hands-only | The Review reads it (BUILT) |
| C4 | not met, or unclear with no Review; rounds left | Sent back to the build session (BUILT) |
| C5 | as C4, at the round limit | The run goes on with no card; the acceptance row records it (`sentBack: false`) |
| C6 | matches `DeferredProof.Unprovable` | Notice "Recorded as unproven"; never sent back or asked; set aside by `isVerified` |
| C7 | unclear, can't be judged from the change, and the desk question reads no | `standing: unprovable`; as C6 |
| C8 | unclear, and the product question reads yes | `standing: product_call`; one product-call card at once (unless C4 sends the run back first); never sent back; the run lands (P1) |
| C9 | hands-only (`proofNeedsHands`) | Never sent back, never a card; a checklist step when the change lands (L4) |
| C10 | pull request checks or later (BUILT kinds) | Its BUILT notice |
| C11 | the judge is off or gave no answer to the new questions | No standing. C6 by pattern still holds. C7 and C8 fall to C4 and C5 |

### When a run's change lands (the landed sweep, every project)

| # | The run | What happens |
|---|---|---|
| L1 | no C5 criteria open | Nothing filed (loop: D-rows) |
| L2 | C5 criteria open, round < 3 | One fix task (`insertAcceptanceFollowUp`) and a row at `round + 1` |
| L3 | C5 criteria open, round 3 | One Unproven out-of-moves card, `why: rounds_spent` |
| L4 | hands-only criteria the task still names | One checklist step each (`tryItStep`), on the goal's list or else the project's |
| L5 | a Review or QA step at its limit shipped | Its BUILT retry-limit follow-up; no unproven fix task unless C5 also holds |
| L6 | the sweep runs again (start, hourly, event) | Nothing new: every read is repeated inside the write, and every write is keyed |
| L7 | failed or cancelled; never landed | Nothing filed |
| L8 | the product-call card is answered Send Back | `applyAcceptanceAnswer` files its follow-up (BUILT); it is not an unproven round |
| L9 | already handled under the old cards: it has an Acceptance card that isn't a product-call card | Skipped whole: the first sweep after the upgrade files nothing for its 30 days of history |
| L10 | a `try-it:<run>` fold key exists | No checklist steps for it |
| L11 | its fix task was cancelled, or its row is gone (`taskId` null) | One Unproven out-of-moves card, `why: fix_cancelled`; it is never re-filed silently |

### The Unproven out-of-moves card

| # | Answer | Effect |
|---|---|---|
| O1 | Spend More Attempts, by the builder | `fixUnproven(id, null)`: one more fix task at round + 1, past the limit; `setUnprovenFollowUp` inserts or replaces the run's row |
| O2 | Change the Task, by the builder (a note is needed, BUILT) | `fixUnproven(id, note)` |
| O3 | Drop It, by the builder | `dropUnproven(id)`: the criteria come off every chain task. In the loop, `queueIssueCheck` |
| O4 | Any answer by any other answerer | Refused before the hook (`InboxAnswerRefused`). Flags are not delegable (`delegableKindOf` returns null) |
| O5 | the fix that O1 or O2 filed is cancelled too | The run's row holds the new task and round, so `unprovenCardKey(run, round)` is new: one new card, with `why: fix_cancelled` |

### Done in the loop (Linear, task 6)

| # | The issue's chain | Linear issue |
|---|---|---|
| D1 | `issueVerified`: a task landed, none open, the newest landed one verified, every unverified landed one followed | Done |
| D2 | the newest landed task has C5 criteria open, with its fix task queued or running | review status |
| D3 | rounds spent (L3) or fix cancelled (L11) | review status, with the out-of-moves card |
| D4 | a Review or QA step's last verdict is a reject (limit or repeat findings) | review status |
| P1 | a product call is open at landing | review status until it is answered Accept or Drop, then `queueIssueCheck` |
| U1 | landed with no acceptance row, unread criteria, or a send-back as its newest row, while the task names lane-provable criteria | review status; one notice; re-read hourly (task 7) |
| D5 | landed on a side branch (`landing.kind` branch) | Not Done; review status |
| D6 | a person moved the issue to another started status since 10db's last set | 10db still moves it (`ownsStarted`) |
| D7 | the issue is in a completed or canceled type | Left alone (BUILT, `MOVABLE`) |
| D8 | the team's Done can't be named (`doneStatus` null) | Nothing moves; the landing is recorded with no status set |
| D9 | the project has a steering note | Ignored for status: the guard refuses any state not 10db's pick |
| D10 | a chain task lands, or a card answer changes the outcome | `queueIssueCheck` for the link holder; the daily check also reads the chain |

### Re-reading a loop run that landed unread (task 7)

| # | Event | What happens |
|---|---|---|
| R1 | U1 holds and the judge is ready | `rereadAcceptance` reads the run's own commits and records a new acceptance row (`sentBack: false`). Then the sweep acts on it as L1-L3 do, and `queueIssueCheck` runs |
| R2 | the judge is not ready | The notice says why; tried again later (R5) |
| R3 | the run's commits can no longer be read (`unreachable`) | The notice says so; the issue stays at review; tried again with back-off (R5), in case the commits come back with a fetch |
| R4 | the 30-day window passes | No more tries; the notice stands |
| R5 | misses repeat (`not_ready` or `unreachable`) | Back-off: 1 hour, then 6 hours, then daily, kept in `loop-reread.<run>` |

### The loop's gates (tasks 8, 9)

| # | Event | What happens |
|---|---|---|
| G1 | a change hits an Ask or Hold watchpoint | One Show notice. A Review is forced (`loopReviewReason`), and its brief carries the judge's read. No Look card, hold or read-disagreement card |
| G2 | a reviewer's ⚠ on a watched file at the round limit | No `raiseWarnedLookCard`; the BUILT retry-limit follow-up holds the findings |
| G3 | a change touches a guardrail path and ships a pull request | The BUILT Merge card and hold, unchanged |
| G4 | a no-gate loop run's last Implement step ends | The acceptance pass runs in `finishWithoutGate`; C4 sends back |
| G5 | a no-gate loop run reaches its end, in `finishWithoutGate` or `finishApproved` | It lands as Check's Land would (`landThenDone`, or `markDone` with no lane branch), with no Check card |
| G6 | as G5, but the change has `guardrailHits` and lands outside a pull request | The BUILT Check card (`waitForBuilder`): a guardrail change always waits for one card |
| G7 | its plan names a call of the builder's | The plan card, worded as that call (BUILT) |
| G8 | its plan has doubt (no plan, no call list, no approving plan review) | Back to the Plan step with the doubt as its note while `planStep.attempts < reviewRounds`; then it goes ahead |
| G9 | the loop setting is added or removed mid-run | The run keeps `workstreams.loop` from its creation; Linear moves read the setting live |

## Tracks

- **Track A, every project:** 1 → 2 → 3 → 4 → 5.
- **Track B, the loop:** 6 → 7 → 8 → 9. It starts once task 4 has merged into the integration branch. Task 7
  extends task 4's sweep, and tasks 7-9 edit `runner.ts`, which tasks 3 and 4 also touch. Task 5 and Track B can
  run side by side.

## Tasks

1. **Contracts, tables and stores.** The unprovable pattern table and `standing`. The checklist and loop shapes.
   Two tables, `workstreams.loop`, their stores, `followUpChainOf`, and the migration. Card: `task-1.md`.
2. **The acceptance read.** Two new questions in the second call, `standing`, and the new unproven rule.
   Card: `task-2.md`.
3. **No acceptance card at the gate.** The product-call card and the unprovable notice. Card: `task-3.md`.
4. **The landed sweep.** It adds checklist steps, files fix tasks with rounds, and raises the Unproven
   out-of-moves card, which only the builder answers. It replaces the Try it sweep. Card: `task-4.md`.
5. **The QA checklist you see.** The routes, the goal page and Factory, the product-call card's words, and the
   e2e. Card: `task-5.md`.
6. **The loop and Linear Done.** It builds the verified rule for each run and each chain, and moves the issue to
   Done. It also adds the guard, the chain-aware daily check, and the issue checks. Card: `task-6.md`.
7. **Re-read a loop run that landed unread.** Card: `task-7.md`.
8. **Quiet watchpoints in the loop.** Card: `task-8.md`.
9. **The loop's plan and check gates.** Card: `task-9.md`.
