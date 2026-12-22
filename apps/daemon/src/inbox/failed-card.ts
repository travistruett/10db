import {
  CARD_RELEASED_WORKSTREAMS,
  CARD_WAITS_UNASKED,
  isBuilderCard,
  CARD_RESOLVES_WHEN,
  ReleasedWorkstreams,
  type CardBrief,
  Urgency,
  cardType,
  CardType,
  type BatchId,
  type InboxItemDto,
  type InboxOption,
  type ProjectId,
  TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import {
  findOpenByFoldKey,
  onboardingProjectOf,
  updateInboxItem,
  type DbReader,
  type Json,
  type WriteContext,
} from '@10db/db';
import { z } from 'zod';
import { CardTier } from './card-tier';
import { CAUSE_SYMPTOMS, causeSymptomsOf, withHoldingUp } from './cause-detail';
import {
  FAILED_CARD_KEY_PREFIX,
  failedCardChoices,
  failedCardIfLeft,
  failedCardKey,
  failedCardStanding,
  waitingSentence,
} from './failed-card-choices';
import { fitSentence, fitTitle, firstSentence } from './card-words';
import { ParkedNeed } from './failure-words';
import { flagCard, withdrawCard } from './service';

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
  /** The card's title: what failed, and the question when an answer is yes to it (`failedTitle`). */
  readonly title?: string;
  /** The card's first line, saying what failed; the title stands there without it. */
  readonly happened?: string;
  /** Why the move is the builder's, and what has to change for the work to go on. */
  readonly yours?: string;
  /** The label of the answer the card recommends. */
  readonly recommendation?: string;
  readonly options?: readonly InboxOption[];
  readonly detail?: Record<string, Json>;
  /** What 10db needs for a run it could not finish: with nothing, the card is not in Open until a task waits on it. */
  readonly parked?: ParkedNeed;
}

/**
 * What the failed card opens with. Without `yours` it claims no used-up limit, only that the next move is the
 * builder's call. Which moves there are differs by card, and the answers' own lines say what each does.
 */
function failedBrief(input: {
  readonly happened: string;
  readonly yours: string | undefined;
  readonly runs: number;
  readonly ifLeft: string;
}): CardBrief {
  return {
    happened: fitSentence(input.happened),
    yours:
      input.yours ??
      "10db won't take this any further by itself, so what happens to it next is your call.",
    did:
      input.runs > 1
        ? [`Ran the task ${String(input.runs)} times, and each run failed.`]
        : ['Stopped the run and kept its work as it stood.'],
    ifLeft: input.ifLeft,
  };
}

/**
 * Whether the card waits before it is the builder's. 10db and the agents get 30 minutes to settle a first failure; a
 * run 10db could not finish has had its tries, so what only the builder can give is asked at once.
 */
function waitOf(
  parked: ParkedNeed | undefined,
  tier: CardTier,
): boolean | typeof CARD_WAITS_UNASKED {
  if (parked === undefined) return tier === CardTier.Ask;
  return parked === ParkedNeed.Nothing ? CARD_WAITS_UNASKED : false;
}

/**
 * Raises the task's failed card in the caller's write, or folds the failure into the one already open:
 * the card then speaks for this run, its answers act on it, and its brief counts the runs. The earlier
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
    ...cardType(CardType.TaskFailed),
    ...(attached === null ? {} : { [CAUSE_SYMPTOMS]: attached }),
    ...(runs > 1 ? { [FAILED_RUNS]: runs } : {}),
    ...(released.length > 0 ? { [CARD_RELEASED_WORKSTREAMS]: released } : {}),
    ...(run.batchId === undefined || run.batchId === null
      ? {}
      : { [CARD_RESOLVES_WHEN]: { event: 'batch_over', batchId: run.batchId } }),
  };
  const { options, detail: stored } = failedCardChoices(content.options ?? [], detail);
  // A card the builder was already asked stays theirs, its answers replaced by this run's (`flagCard` would keep the
  // earlier run's answers on a builder card a status repeats).
  const { tier, decision } = failedCardStanding(
    options.length > 0 || (open !== undefined && isBuilderCard(open)),
  );
  const title = fitTitle(content.title ?? 'A task failed');
  const card = flagCard(ctx, {
    projectId: run.projectId,
    workstreamId: run.id,
    tier,
    urgency: Urgency.High,
    closesWhen: {
      by: 'withdrawn',
      when: 'the run is retried, cancelled or shipped (cancelForWorkstream), or a later run of the task finishes',
    },
    decision,
    title,
    brief: failedBrief({
      happened: waitingSentence(content.happened ?? firstSentence(content.body)),
      yours: content.yours,
      runs,
      ifLeft: failedCardIfLeft(attached !== null, options.length > 0),
    }),
    body: withHoldingUp(content.body, stored),
    ...(content.recommendation === undefined ? {} : { recommendation: content.recommendation }),
    ...(options.length === 0 ? {} : { options }),
    ...(Object.keys(stored).length === 0 ? {} : { detail: stored }),
    foldKey,
    refresh: true,
    waits: waitOf(content.parked, tier),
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
