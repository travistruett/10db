import {
  BuilderOwns,
  CardDecider,
  DecisionRule,
  TaskId,
  Urgency,
  type InboxAnswer,
  type InboxItemDto,
  type ProjectDto,
  type ProjectId,
} from '@10db/contracts';
import {
  findOpenByFoldKey,
  isRuleAsking,
  keepFiledTasks,
  listActiveProjects,
  retireUntouchedTasks,
  untouchedFiledTasks,
  type UntouchedTask,
  type WriteContext,
} from '@10db/db';
import { z } from 'zod';
import type { StateStore } from '../events';
import type { Logger } from '../log';
import { BY_ANSWER, CardTier, decidedByBuilder } from './card-tier';
import { postNotice } from './notice';
import { flagCard, withdrawCard } from './service';

/** How long a task 10db filed by itself sits in the Icebox untouched before 10db removes it. */
const UNTOUCHED_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

const FOLD_KEY = 'icebox-retire';
const RETIRE_DETAIL = 'iceboxRetire';
const RetireDetail = z.object({ taskIds: z.array(TaskId) });

const RetireChoice = { Remove: 'Remove Them', Keep: 'Keep Them' } as const;

/** Titles a row or a card lists; the rest are counted. */
const TITLES_SHOWN = 30;

const counted = (n: number): string => (n === 1 ? '1 task' : `${String(n)} tasks`);

function titleList(tasks: readonly UntouchedTask[]): string {
  const shown = tasks.slice(0, TITLES_SHOWN).map((t) => `- ${t.title}`);
  const more = tasks.length - shown.length;
  return [...shown, ...(more > 0 ? [`- and ${String(more)} more`] : [])].join('\n');
}

const filedBefore = (now: string): string =>
  new Date(Date.parse(now) - UNTOUCHED_DAYS * DAY_MS).toISOString();

/** The one Activity row a removal leaves: how many, which, and the Undo that puts them back. */
function postRetired(
  ctx: WriteContext,
  projectId: ProjectId,
  retired: readonly UntouchedTask[],
): void {
  postNotice(ctx, {
    tier: CardTier.Notice,
    projectId,
    taskId: null,
    key: `${FOLD_KEY}:${ctx.now}`,
    tone: 'info',
    line: `Removed ${counted(retired.length)} from the Icebox that 10db filed and nobody touched for ${String(UNTOUCHED_DAYS)} days`,
    body: `10db filed these by itself. Nobody edited, moved or added to them, and no task waits on them. Undo puts them all back in the Icebox, where 10db then leaves them.\n\n${titleList(retired)}`,
    decision: {
      by: CardDecider.Rule,
      rule: DecisionRule.IceboxRetired,
      confidence: null,
      undo: {
        state: 'undoable',
        action: { kind: 'restore_tasks', projectId, taskIds: retired.map((t) => t.id) },
      },
    },
  });
}

/** Retires the project's untouched filed tasks, or asks first when the builder set the rule to ask. */
function retireIn(ctx: WriteContext, projectId: ProjectId): number {
  const before = filedBefore(ctx.now);
  const card = findOpenByFoldKey(ctx.tx, projectId, FOLD_KEY);
  if (!isRuleAsking(ctx.tx, projectId, DecisionRule.IceboxRetired)) {
    if (card !== undefined) withdrawCard(ctx, card.id);
    const retired = retireUntouchedTasks(ctx, projectId, before);
    if (retired.length > 0) postRetired(ctx, projectId, retired);
    return retired.length;
  }
  const tasks = untouchedFiledTasks(ctx.tx, projectId, before);
  if (tasks.length === 0) {
    if (card !== undefined) withdrawCard(ctx, card.id);
    return 0;
  }
  flagCard(ctx, {
    projectId,
    workstreamId: null,
    tier: CardTier.Ask,
    urgency: Urgency.Low,
    closesWhen: BY_ANSWER,
    decision: decidedByBuilder(BuilderOwns.ProductAndTaste),
    title: `Remove ${counted(tasks.length)} nobody touched from the Icebox?`,
    body: `10db filed these by itself, and nobody edited, moved or added to them for ${String(UNTOUCHED_DAYS)} days.\n\n${titleList(tasks)}`,
    brief: {
      happened: `${counted(tasks.length)} 10db filed by itself sat in the Icebox untouched for ${String(UNTOUCHED_DAYS)} days.`,
      yours: 'You asked to decide these removals yourself.',
      did: ['Removed nothing.'],
      ifLeft: 'They stay in the Icebox.',
    },
    options: [
      { label: RetireChoice.Remove, description: 'Takes them off the Board; Activity can undo it' },
      {
        label: RetireChoice.Keep,
        description: 'Leaves them, and 10db never asks about them again',
      },
    ],
    recommendation: RetireChoice.Remove,
    detail: { [RETIRE_DETAIL]: { taskIds: tasks.map((t) => t.id) } },
    foldKey: FOLD_KEY,
    refresh: true,
    sentUp: DecisionRule.IceboxRetired,
  });
  return 0;
}

/**
 * Removes, in every active project, the tasks 10db filed by itself that sat in the Icebox untouched for
 * `UNTOUCHED_DAYS`, with one Activity row a project. One write per project, so a refusal (a batch being cut)
 * leaves that project as it was until the next night and stops no other. Never throws, so the rest of the nightly
 * job runs.
 */
export function retireUntouchedFiled(deps: {
  readonly state: StateStore;
  readonly logger: Logger;
}): void {
  const failed = (error: unknown, projectId: ProjectId | null): void => {
    deps.logger.warn(
      { projectId, err: error },
      'could not retire untouched Icebox tasks; the next night tries again',
    );
  };
  let projects: ProjectDto[] = [];
  try {
    projects = listActiveProjects(deps.state.db);
  } catch (error) {
    failed(error, null);
  }
  for (const { id } of projects) {
    try {
      const retired = deps.state.write((ctx) => retireIn(ctx, id));
      if (retired > 0)
        deps.logger.info({ projectId: id, retired }, 'retired untouched Icebox tasks');
    } catch (error) {
      failed(error, id);
    }
  }
}

/**
 * Acts on the card's answer inside the write that records it: Remove Them retires those still untouched now, and
 * Keep Them marks every one it named as kept. Any other card or answer changes nothing.
 */
export function applyIceboxRetireAnswer(
  ctx: WriteContext,
  item: InboxItemDto,
  answer: Pick<InboxAnswer, 'choice'>,
): void {
  const detail = RetireDetail.safeParse(item.detail?.[RETIRE_DETAIL]);
  if (!detail.success) return;
  const { taskIds } = detail.data;
  if (answer.choice === RetireChoice.Keep) keepFiledTasks(ctx, taskIds);
  if (answer.choice !== RetireChoice.Remove) return;
  const retired = retireUntouchedTasks(ctx, item.projectId, filedBefore(ctx.now), taskIds);
  if (retired.length > 0) postRetired(ctx, item.projectId, retired);
}
