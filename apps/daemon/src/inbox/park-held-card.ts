import { BuilderOwns, type InboxItemDto, type ProjectId, TaskId, Urgency } from '@10db/contracts';
import {
  findOpenByFoldKey,
  getTask,
  listOpenByFoldKeyPrefix,
  updateInboxItem,
  type DbReader,
  type Json,
  type WriteContext,
} from '@10db/db';
import { CardTier, decidedByRule } from './card-tier';
import { fitTitle } from './card-words';
import { flagCard, withdrawCard } from './service';

/** How long the card stands before it asks the builder to switch the project's folder back. */
const ASKS_AFTER_MS = 15 * 60_000;
const RUNS_DETAIL = 'runs';

interface HeldRun {
  readonly taskId: TaskId;
  readonly title: string;
}

const FOLD_PREFIX = 'lane-park-off-base:';

function foldKey(projectId: ProjectId): string {
  return `${FOLD_PREFIX}${projectId}`;
}

function heldRuns(detail: Record<string, Json> | null | undefined): HeldRun[] {
  const listed = detail?.[RUNS_DETAIL];
  if (!Array.isArray(listed)) return [];
  const runs: HeldRun[] = [];
  for (const entry of listed) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const { taskId, title } = entry;
    const id = TaskId.safeParse(taskId);
    if (id.success && typeof title === 'string') runs.push({ taskId: id.data, title });
  }
  return runs;
}

/** The runs the card holds, and their tasks as the row's source line reads them. */
function runsDetail(runs: readonly HeldRun[]): Record<string, Json> {
  return {
    [RUNS_DETAIL]: runs.map((run) => ({ taskId: run.taskId, title: run.title })),
    taskIds: runs.map((run) => run.taskId),
  };
}

function wording(
  runs: readonly HeldRun[],
  branch: string,
  base: string,
): { title: string; body: string } {
  return {
    title: fitTitle("The project's folder is on another branch, so tasks are waiting"),
    body: [
      "Tasks can't put their work aside while the project's folder is on another branch.",
      `The folder is on ${branch}, not ${base}. Switch it back to ${base} and 10db goes on; it tries again every few minutes, and this card closes itself once the work is aside.`,
      "Until then the tasks' files stay in the folder and hold their areas, so tasks that share those areas wait. Waiting:",
      ...runs.map((run) => `- ${run.title}`),
    ].join('\n'),
  };
}

/**
 * The project's one card for runs whose work can't leave Your folder because it is on another branch:
 * the runs it names, the branch it is on and what 10db waits for. A status card that asks the builder only if it
 * stands long, since switching the folder's branch has no button; every held run of the project shares it.
 */
export function holdOffBaseCard(
  ctx: WriteContext,
  input: {
    readonly projectId: ProjectId;
    readonly taskId: TaskId;
    readonly branch: string;
    readonly base: string;
  },
): void {
  const open = findOpenByFoldKey(ctx.tx, input.projectId, foldKey(input.projectId));
  const runs = heldRuns(open?.detail).filter((run) => run.taskId !== input.taskId);
  runs.push({ taskId: input.taskId, title: getTask(ctx.tx, input.taskId).title });
  const { title, body } = wording(runs, input.branch, input.base);
  flagCard(ctx, {
    projectId: input.projectId,
    workstreamId: null,
    tier: CardTier.Status,
    urgency: Urgency.Normal,
    closesWhen: { by: 'withdrawn', when: 'no run is held off its base branch (lane-park)' },
    decision: decidedByRule(),
    escalation: {
      afterMs: ASKS_AFTER_MS,
      owns: BuilderOwns.YourHands,
      title: fitTitle("Switch the project's folder back to its branch so tasks can go on"),
      options: [
        {
          label: 'Keep Waiting',
          description:
            "Changes nothing. Switch the project's folder back to its branch and 10db goes on by itself.",
        },
      ],
    },
    title,
    body,
    detail: { ...runsDetail(runs), branch: input.branch, base: input.base },
    foldKey: foldKey(input.projectId),
    refresh: true,
  });
}

/** Takes a run off the project's off-base card when its park settles; the card closes with its last run. */
export function settleOffBaseCard(
  ctx: WriteContext,
  input: { readonly projectId: ProjectId; readonly taskId: TaskId },
): void {
  const open = findOpenByFoldKey(ctx.tx, input.projectId, foldKey(input.projectId));
  if (open === undefined) return;
  narrowCard(
    ctx,
    open,
    heldRuns(open.detail).filter((run) => run.taskId !== input.taskId),
  );
}

/** The projects whose off-base card is open. */
export function projectsWithOffBaseCard(db: DbReader): ProjectId[] {
  return listOpenByFoldKeyPrefix(db, FOLD_PREFIX).map((card) => card.projectId);
}

/**
 * Keeps on the project's off-base card only the runs whose tasks are in `held`, and withdraws the card
 * when none are. A run stops being held without its park settling when it starts again, is moved out
 * of Failed or has its claims taken, so the card follows what is held, not what settled. Answers
 * whether the card changed.
 */
export function keepOffBaseRuns(
  ctx: WriteContext,
  projectId: ProjectId,
  held: ReadonlySet<TaskId>,
): boolean {
  const open = findOpenByFoldKey(ctx.tx, projectId, foldKey(projectId));
  if (open === undefined) return false;
  return narrowCard(
    ctx,
    open,
    heldRuns(open.detail).filter((run) => held.has(run.taskId)),
  );
}

function narrowCard(ctx: WriteContext, open: InboxItemDto, runs: readonly HeldRun[]): boolean {
  if (runs.length === heldRuns(open.detail).length) return false;
  if (runs.length === 0) {
    withdrawCard(ctx, open.id);
    return true;
  }
  const { branch, base } = open.detail ?? {};
  const words = wording(
    runs,
    typeof branch === 'string' ? branch : 'another branch',
    typeof base === 'string' ? base : 'its base',
  );
  updateInboxItem(ctx, open.id, {
    ...words,
    detail: { ...open.detail, ...runsDetail(runs) },
  });
  return true;
}
