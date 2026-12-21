import { Urgency, type ProjectId, type TaskId } from '@10db/contracts';
import { findOpenByFoldKey, getTask, type WriteContext } from '@10db/db';
import { CardTier, decidedByRule } from './card-tier';
import { fitTitle } from './card-words';
import { flagCard, withdrawCard } from './service';

/** A task has one card per prerequisite it waits on, so a repeat of the call is the same card. */
const prerequisiteCardKey = (taskId: TaskId, prerequisiteId: TaskId): string =>
  `waits-on:${taskId}:${prerequisiteId}`;

/**
 * Raises the card, in the caller's write, for a task whose run waits on a prerequisite. It is a status
 * card with no run behind it: nothing parks or waits on it, and it only says what the task waits for.
 */
export function raisePrerequisiteCard(
  ctx: WriteContext,
  input: {
    readonly projectId: ProjectId;
    readonly taskId: TaskId;
    readonly prerequisiteId: TaskId;
    readonly why: string;
  },
): void {
  const task = getTask(ctx.tx, input.taskId);
  const prerequisite = getTask(ctx.tx, input.prerequisiteId);
  flagCard(ctx, {
    projectId: input.projectId,
    workstreamId: null,
    tier: CardTier.Status,
    urgency: Urgency.Normal,
    closesWhen: {
      by: 'withdrawn',
      when: 'the task starts again after its prerequisite merged, or its run is cancelled (withdrawPrerequisiteCards)',
    },
    decision: decidedByRule(),
    title: fitTitle('A task is waiting for the task it needs'),
    body: [
      "The task can't go on until the one it needs is merged, and it starts again by itself then.",
      `${task.title} waits for ${prerequisite.title}: ${input.why}`,
      'No session runs and no acceptance criterion is checked until then.',
    ].join('\n\n'),
    detail: { taskIds: [input.taskId] },
    foldKey: prerequisiteCardKey(input.taskId, input.prerequisiteId),
  });
}

/**
 * Closes, in the caller's write, every card saying the task waits on one of `prerequisiteIds`: the run
 * starts again, or it was cancelled.
 */
export function withdrawPrerequisiteCards(
  ctx: WriteContext,
  input: {
    readonly projectId: ProjectId;
    readonly taskId: TaskId;
    readonly prerequisiteIds: readonly TaskId[];
  },
): void {
  for (const prerequisiteId of input.prerequisiteIds) {
    const open = findOpenByFoldKey(
      ctx.tx,
      input.projectId,
      prerequisiteCardKey(input.taskId, prerequisiteId),
    );
    if (open !== undefined) withdrawCard(ctx, open.id);
  }
}
