# Task 1: contracts, tables and stores

Read the index's Brief and Global Constraints first. Size: Core (a pure rule table that decides what is never
asked, and the migration). Nothing calls the new stores until task 4. Behavior changes only where `deferredProof`
is read today, and those callers already set its BUILT kinds aside.

**Files:**

- `packages/contracts/src/deferred-proof.ts`: `DeferredProof.Unprovable` and its pattern table.
- `packages/contracts/src/acceptance.ts`: `CriterionStanding`, and `standing` on `AcceptanceCriterionResult`.
- `packages/contracts/src/ids.ts`: `QaChecklistItem` in `ID_SCHEMAS` and `ID_PREFIX` (`qci`, which no kind uses).
- New `packages/contracts/src/qa-checklist.ts` and `packages/contracts/src/linear-loop.ts`, exported from the
  package entry. Regenerate `generated/` with `pnpm --filter @10db/contracts generate`; never edit it by hand.
- `packages/db/src/schema.ts`: `qaChecklistItems`, `unprovenFollowUps`, `workstreams.loop`.
- New stores, exported from the package entry:
  - `packages/db/src/store/qa-checklist.ts`
  - `packages/db/src/store/unproven-follow-ups.ts`
  - `packages/db/src/store/follow-up-chain.ts`
  - `packages/db/src/store/linear-loop.ts`
- `packages/db/src/store/workstreams.ts`: `insertWorkstream` stamps `loop`. `WorkstreamRow` and `WorkstreamDto`
  carry it.
- The generated migration under `packages/db/drizzle/` (see Global Constraints on regenerating it last).
- `packages/db/AGENTS.md`: the store catalogue lines.
- `apps/daemon/src/acceptance/read.test.ts`: extend only.

**Implements, exactly:**

```ts
export const DeferredProof = {
  PullRequestChecks: 'pull_request_checks',
  Later: 'later',
  /** NEW: flakes, load, many runs: no lane proves it and the builder at a desk could not judge it better. */
  Unprovable: 'unprovable',
} as const;
export function deferredProof(criterion: string): DeferredProof | null;

export const CriterionStanding = { Unprovable: 'unprovable', ProductCall: 'product_call' } as const;
export type CriterionStanding = (typeof CriterionStanding)[keyof typeof CriterionStanding];
export const AcceptanceCriterionResult = z.object({
  criterion: z.string().min(1),
  verdict: z.enum(['met', 'not_met', 'unclear', 'unread']),
  note: z.string(),
  standing: z.enum(CriterionStanding).optional(),
});

export const QaChecklistItemId = ID_SCHEMAS.QaChecklistItem;
export type QaChecklistItemId = IdOf<'QaChecklistItem'>;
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
export const QaChecklistQuery = z.strictObject({ goalId: GoalId.optional() });
export const QaChecklistItemPatch = z.strictObject({ done: z.boolean() });

export const LinearLoop = z.strictObject({
  linearProjectId: z.string().min(1).max(200),
  name: z.string().min(1).max(200),
});
export type LinearLoop = z.infer<typeof LinearLoop>;
export const linearLoopKey = (projectId: ProjectId): string => `linear-loop.${projectId}`;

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
export function listQaChecklist(
  db: DbReader,
  where: { readonly projectId: ProjectId; readonly goalId: GoalId | null },
): QaChecklistItemDto[];
export function setQaChecklistItemDone(
  ctx: WriteContext,
  id: QaChecklistItemId,
  done: boolean,
): QaChecklistItemDto;

export interface UnprovenFollowUp {
  readonly taskId: TaskId | null;
  readonly round: number;
}
/** Inserts the run's row, or replaces its task and round. */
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

export function projectLoop(db: DbReader, projectId: ProjectId): LinearLoop | null;
```

**The tables.** As the index's `schema.ts` block says, including the ON DELETE rules:

- `qa_checklist_items`: project, task and workstream cascade. The goal is SET NULL, so a removed goal's steps fall
  to the project's list.
- `unproven_follow_ups`: keyed by the source workstream, which cascades. The fix task is SET NULL, so a deleted fix
  task leaves a row the sweep can see (L11).
- `workstreams.loop`: an integer boolean, not null, default false. `insertWorkstream` sets it from
  `projectLoop(ctx.tx, task.projectId) !== null`, once.

**The pattern table (`UNPROVABLE`).** It is closed and lives beside `LATER` and `PULL_REQUEST_CHECKS`.
`deferredProof` tests it after `LATER` and before the pull request patterns. It is anchored to:

- flakes: `flaky`, `flake(s)`, `flakiness`, `intermittent(ly)`;
- load: `under load`, and `under (heavy|parallel|concurrent) …`;
- repetition: `on its first run` with `no rerun` or `without a retry` beside it, and `\d+ (consecutive|in a row)
  runs`.

"Over the next N runs" stays `Later`, since `LATER` is tested first. "First run" alone means the first-run screen
in this repo, so its row needs the rerun clause. "Passes on its first run, under load too, with no rerun" (spec
"3.1 Every project") must read `Unprovable`. `hands.ts` `handsCause` already returns undefined for any
`deferredProof` kind; leave it.

**Stores.**

- `addQaChecklistSteps`: `onConflictDoNothing` on (workstream_id, step); returns the rows inserted.
- `listQaChecklist`: joins `tasks` for `taskTitle`; filters `goal_id IS NULL` when `goalId` is null; open first,
  then by `created_at`.
- `setQaChecklistItemDone`: sets `done_at` to `ctx.now` or null. An unknown id throws `NotFoundError`
  (`packages/contracts/src/errors.ts`).
- `setUnprovenFollowUp`: an insert with `onConflictDoUpdate` on `source_workstream_id`, setting `task_id` and
  `round`.
- `fixRoundOf`: the `round` of the row whose `task_id` is the task, else 1.
- `followUpChainOf`: walks up with `skipFollowUpSourceTask` and `followUpSourceTask` to the root, guarding against
  cycles as `linearLinkOf` does. Then it walks down by `tasks.follow_up_of_task_id`, and by `skip_follow_ups` joined
  to the source workstream's task.

**State-table rows:** C6 (the pattern half), C10 (unchanged), G9 (the stamp), and the keys behind L6 and L11.

**Tests.** Extend `it('neither sends back nor asks about a criterion only the pull request or later can show')` in
`apps/daemon/src/acceptance/read.test.ts` with Unprovable rows. Include the motivating criterion, one "flaky" and
one "under load". Add three near misses that must stay null: "the first-run screen shows", "under the loading
spinner" and "every run of the wizard saves". It is a pure rule table, so it is core.

Value card: `protects=unprovable criteria never reach the builder; fails_when=a pattern misses or overreaches;
why_new=pure rule table; no_claim=the judge's desk question`.

No store tests: tasks 4 and 6 exercise the stores through real SQLite.

**Spec sections:** "3.1 Every project: acceptance and Try it (ruling, 2026-12-01)", the bullet "Unprovable by anyone
at the desk"; "1. Words".
