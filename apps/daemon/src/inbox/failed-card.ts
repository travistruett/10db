import {
  BuilderOwns,
  CARD_RELEASED_WORKSTREAMS,
  CARD_RESOLVES_WHEN,
  clipText,
  ReleasedWorkstreams,
  type CardBrief,
  Urgency,
  WORKSTREAM_FAILED_TITLE_PREFIX,
  type BatchId,
  type InboxItemDto,
  type InboxOption,
  type ProjectId,
  TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import {
  findOpenByFoldKey,
  getTask,
  onboardingProjectOf,
  updateInboxItem,
  type DbReader,
  type Json,
  type WriteContext,
} from '@10db/db';
import { z } from 'zod';
import { CardTier, decidedByBuilder } from './card-tier';
import { CAUSE_SYMPTOMS, causeSymptomsOf, withCauseOptions, withHoldingUp } from './cause-detail';
import { flagCard, withdrawCard } from './service';

/** The fold key prefix of every failure card. */
export const FAILED_CARD_KEY_PREFIX = 'failed:';
/** A task has one failed card: a later run's failure folds into it. */
const failedCardKey = (taskId: TaskId): string => `${FAILED_CARD_KEY_PREFIX}${taskId}`;

/** The task a failure card's fold key names, or null for any other card. */
export function failedCardTaskId(foldKey: string | null): TaskId | null {
  if (!foldKey?.startsWith(FAILED_CARD_KEY_PREFIX)) return null;
  // The key is read back from the database: a boundary, so parse it.
  const parsed = TaskId.safeParse(foldKey.slice(FAILED_CARD_KEY_PREFIX.length));
  return parsed.success ? parsed.data : null;
}

/** The detail key counting the runs of the task whose failures the card has stood for. */
const FAILED_RUNS = 'failedRuns';
const FailedRuns = z.number().int().min(2);

/** The run that failed, as the card needs it. */
export interface FailedRun {
  readonly id: WorkstreamId;
  readonly taskId: TaskId;
  readonly projectId: ProjectId;
  /** The batch the run was in: the card closes itself once it is over (`batch_over`). */
  readonly batchId?: BatchId | null;
}

/** What the card says of the run that failed last, and what its answers act on. */
export interface FailedCardContent {
  readonly body: string;
  /** Replaces the card's "Task failed: <task>" title, for a failure that has its own words. */
  readonly title?: string;
  /** The card's first line, saying what failed; the title stands there without it. */
  readonly happened?: string;
  /** Why the move is the builder's, for a run that stopped with tries still left. */
  readonly yours?: string;
  /** The label of the answer the card recommends. */
  readonly recommendation?: string;
  readonly options?: readonly InboxOption[];
  readonly detail?: Record<string, Json>;
}

/**
 * What the failed card opens with. Unless `yours` says otherwise, the run used up what 10db may try by itself, so
 * the next move is the builder's call. Which moves there are differs by card, and the answers' own lines say what
 * each does.
 */
function failedBrief(input: {
  readonly happened: string;
  readonly yours: string | undefined;
  readonly runs: number;
  readonly hasAnswers: boolean;
}): CardBrief {
  return {
    happened: clipText(input.happened, 200),
    yours:
      input.yours ??
      'The run used all the tries 10db may take by itself, so only you can say what happens to it next.',
    did:
      input.runs > 1
        ? [`Ran the task ${String(input.runs)} times, and each run failed.`]
        : ['Stopped the run and kept its work as it stood.'],
    ifLeft: input.hasAnswers
      ? 'Stays here, and the task goes no further, until you answer.'
      : 'Stays here until you dismiss it; nothing more runs for the task meanwhile.',
  };
}

/**
 * Raises the task's failed card in the caller's write, or folds the failure into the one already open:
 * the card then speaks for this run, its answers act on it, and its title counts the runs. The earlier
 * runs leave its targets but keep the minutes they waited on it, as a lane cancelled off a card does.
 * An onboarding repair raises none: its task is hidden, and the onboarding run says how it ended.
 */
export function flagFailedRun(ctx: WriteContext, run: FailedRun, content: FailedCardContent): void {
  if (onboardingProjectOf(ctx.tx, run.taskId) !== null) return;
  const foldKey = failedCardKey(run.taskId);
  const open = findOpenByFoldKey(ctx.tx, run.projectId, foldKey);
  const earlier = (open?.targets ?? []).map((t) => t.workstreamId).filter((id) => id !== run.id);
  // The detail is JSON read back from the database: a boundary, so parse it.
  const counted = FailedRuns.safeParse(open?.detail?.[FAILED_RUNS]).data ?? 1;
  const runs = open === undefined ? 1 : counted + (earlier.length > 0 ? 1 : 0);
  const released = [
    ...new Set([
      ...(ReleasedWorkstreams.safeParse(open?.detail?.[CARD_RELEASED_WORKSTREAMS]).data ?? []),
      ...earlier,
    ]),
  ];
  // What was attached to the card stays: a refresh replaces the detail, options and body.
  const attached = causeSymptomsOf(open?.detail);
  const detail: Record<string, Json> = {
    ...content.detail,
    ...(attached === null ? {} : { [CAUSE_SYMPTOMS]: attached }),
    ...(runs > 1 ? { [FAILED_RUNS]: runs } : {}),
    ...(released.length > 0 ? { [CARD_RELEASED_WORKSTREAMS]: released } : {}),
    ...(run.batchId === undefined || run.batchId === null
      ? {}
      : { [CARD_RESOLVES_WHEN]: { event: 'batch_over', batchId: run.batchId } }),
  };
  const options = withCauseOptions(content.options ?? [], detail);
  const task = getTask(ctx.tx, run.taskId);
  const title =
    content.title ??
    `${WORKSTREAM_FAILED_TITLE_PREFIX}${task.title}${runs > 1 ? ` (${String(runs)} runs)` : ''}`;
  const card = flagCard(ctx, {
    projectId: run.projectId,
    workstreamId: run.id,
    tier: CardTier.Ask,
    urgency: Urgency.High,
    closesWhen: {
      by: 'withdrawn',
      when: 'the run is retried, cancelled or shipped (cancelForWorkstream), or a later run of the task finishes',
    },
    decision: decidedByBuilder(BuilderOwns.OutOfMoves),
    title,
    brief: failedBrief({
      happened: content.happened ?? title,
      yours: content.yours,
      runs,
      hasAnswers: options.length > 0,
    }),
    body: withHoldingUp(content.body, detail),
    ...(content.recommendation === undefined ? {} : { recommendation: content.recommendation }),
    ...(options.length === 0 ? {} : { options }),
    ...(Object.keys(detail).length === 0 ? {} : { detail }),
    foldKey,
    refresh: true,
  });
  if (earlier.length > 0)
    updateInboxItem(ctx, card.id, { targets: [{ workstreamId: run.id, sessionId: null }] });
}

/** Closes the task's failed card in the caller's write, once a run of the task has finished. */
export function withdrawFailedCard(ctx: WriteContext, run: FailedRun): void {
  const open = findOpenByFoldKey(ctx.tx, run.projectId, failedCardKey(run.taskId));
  if (open !== undefined) withdrawCard(ctx, open.id);
}

/** The title of the task's open failed card, or null when none is open. */
export function openFailedCardTitle(
  db: DbReader,
  run: { readonly projectId: ProjectId; readonly taskId: TaskId },
): string | null {
  return findOpenByFoldKey(db, run.projectId, failedCardKey(run.taskId))?.title ?? null;
}

/** The task's open failed card when it speaks for `run`: the cause that tasks waiting on the run attach to. */
export function openFailedCardFor(
  db: DbReader,
  run: { readonly id: WorkstreamId; readonly projectId: ProjectId; readonly taskId: TaskId },
): InboxItemDto | undefined {
  const open = findOpenByFoldKey(db, run.projectId, failedCardKey(run.taskId));
  return open?.targets.some((t) => t.workstreamId === run.id) ? open : undefined;
}

/**
 * Says on the task's open failed card, after the run's own reason, what became of the run's work once
 * it failed. Each call replaces the last one's words. Answers false when no open card speaks for the
 * run, so the caller can say it another way.
 */
export function noteOnFailedCard(
  ctx: WriteContext,
  run: FailedRun & { readonly failureReason: string | null },
  note: string,
): boolean {
  const open = openFailedCardFor(ctx.tx, run);
  if (open === undefined) return false;
  const reason = run.failureReason ?? 'The run failed.';
  updateInboxItem(ctx, open.id, { body: withHoldingUp(`${reason}\n\n${note}`, open.detail) });
  return true;
}
