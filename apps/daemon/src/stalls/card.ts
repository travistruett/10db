import {
  BatchId,
  BuilderOwns,
  InboxKind,
  isTerminal,
  TaskId,
  Urgency,
  WorkstreamId,
  type InboxAnswer,
  type InboxItemDto,
  type InboxOption,
} from '@10db/contracts';
import { getWorkstreamRow, setAppSetting, waitingChain, type WaitCycle } from '@10db/db';
import { z } from 'zod';
import type { StateStore } from '../events';
import {
  CardTier,
  CauseChoice,
  causeSymptomsOf,
  decidedByBuilder,
  decidedByRule,
  endedPrerequisiteOf,
  OutOfMovesKind,
  STATUS_ESCALATES_AFTER_MS,
  outOfMovesEscalation,
  outOfMovesFields,
  type FlagInput,
} from '../inbox';
import type { Logger } from '../log';
import type { StallFault } from './restart-rule';
import { StallAction, stallKeptKey, type Stall } from './rules';
import { STALL } from './thresholds';

/** The `detail` key of a Stuck card: what it was raised for, which its answers act on. */
export const STALL_CARD = 'stallCard';

export const StallCardDetail = z.object({
  key: z.string().min(1),
  fingerprint: z.string(),
  since: z.iso.datetime(),
  workstreamId: WorkstreamId.nullable(),
  batchId: BatchId.nullable(),
  dependencyRunId: WorkstreamId.nullable(),
  waitingRunIds: z.array(WorkstreamId),
  // Defaulted, so a card whose detail has no cycle still parses.
  cycle: z
    .object({
      taskId: TaskId,
      taskTitle: z.string(),
      dependsOnId: TaskId,
      dependsOnTitle: z.string(),
      runId: WorkstreamId,
    })
    .nullable()
    .default(null),
});
export type StallCardDetail = z.infer<typeof StallCardDetail>;

const SINCE = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

const ACTION_WORDS: Readonly<Record<StallAction, string>> = {
  [StallAction.CancelRun]: 'Stops this run, as Cancel on the Board does.',
  [StallAction.RetryDependency]: 'Runs the failed task it waits for again.',
  [StallAction.CancelWaiting]:
    "Cancels the tasks that can't start, so the rest can ship without them.",
  [StallAction.DropDependency]: 'Takes out the dependency that closes the circle of waits.',
  [StallAction.CancelBlocker]: 'Cancels the run that closes the circle of waits.',
  [StallAction.AbandonBatch]: "Gives up the work: it doesn't land.",
  [StallAction.KeepWaiting]:
    'Changes nothing and loses no work; 10db looks again when it has been quiet as long again.',
};

/** What an answer does. The two that break a cycle name its tasks, which are not the card's own. */
function actionWords(action: StallAction, cycle: WaitCycle | null): string {
  if (cycle !== null && action === StallAction.DropDependency)
    return `"${cycle.taskTitle}" stops waiting for "${cycle.dependsOnTitle}". Both tasks stay.`;
  if (cycle !== null && action === StallAction.CancelBlocker)
    return `Cancels the run of "${cycle.taskTitle}", which waits for "${cycle.dependsOnTitle}".`;
  return ACTION_WORDS[action];
}

/** The card's detail, read back from the database: a boundary, so it is parsed. */
export function stallCardOf(item: InboxItemDto): StallCardDetail | null {
  const parsed = StallCardDetail.safeParse(item.detail?.[STALL_CARD]);
  return parsed.success ? parsed.data : null;
}

/**
 * The one Stuck card of a stall: what is stuck, why, since when, and the ways out 10db has. It is the
 * builder's ask when `asked` (the builder set the stuck-run rule to ask); otherwise a status that becomes
 * that ask if the stall is still there after `STATUS_ESCALATES_AFTER_MS`.
 */
export function stallCard(stall: Stall, asked: boolean): FlagInput {
  const detail: StallCardDetail = {
    key: stall.key,
    fingerprint: stall.fingerprint,
    since: stall.since,
    workstreamId: stall.workstreamId,
    batchId: stall.batchId,
    dependencyRunId: stall.dependencyRunId,
    waitingRunIds: [...stall.waitingRunIds],
    cycle: stall.cycle ?? null,
  };
  const options: InboxOption[] = stall.actions.map((label) => ({
    label,
    description: actionWords(label, detail.cycle),
  }));
  const shared = {
    projectId: stall.projectId,
    urgency: Urgency.High,
    closesWhen: { by: 'event', when: { event: 'stall_cleared', key: stall.key } },
    workstreamId: stall.workstreamId,
    title: `Stuck: ${stall.title}`,
    body: [
      stall.reason,
      // A fixed time, in this Mac's own: the card is written once and stays true while it is open.
      `It has not moved since ${SINCE.format(new Date(stall.since))}.`,
      '10db changes nothing by itself; this card closes once it moves.',
    ].join('\n\n'),
    detail: { [STALL_CARD]: detail },
    foldKey: stall.key,
    refresh: true,
  } as const;
  if (asked)
    return {
      ...shared,
      tier: CardTier.Ask,
      decision: decidedByBuilder(BuilderOwns.OutOfMoves),
      options,
    };
  return {
    ...shared,
    tier: CardTier.Status,
    decision: decidedByRule(),
    escalation: { afterMs: STATUS_ESCALATES_AFTER_MS, owns: BuilderOwns.OutOfMoves, options },
  };
}

/** Why a stalled run is out of moves: the three cases `stallMove`'s last row covers. */
export const StallOutOfMovesReason = {
  StopHung: 'stop_hung',
  Again: 'again',
  NoAttempts: 'no_attempts',
  /** The builder answered the card, and the stop that restarts the run has not finished. */
  Restarting: 'restarting',
} as const;
export type StallOutOfMovesReason =
  (typeof StallOutOfMovesReason)[keyof typeof StallOutOfMovesReason];

const OUT_OF_MOVES_WORDS: Readonly<
  Record<StallOutOfMovesReason, { readonly ending: string; readonly sentence: string }>
> = {
  [StallOutOfMovesReason.StopHung]: {
    ending: 'would not stop',
    sentence: '10db tried to stop it to restart it, and the stop did not finish in 2 minutes.',
  },
  [StallOutOfMovesReason.Again]: {
    ending: 'stalled again',
    sentence: '10db restarted it once from its handoff, and it stalled again.',
  },
  [StallOutOfMovesReason.NoAttempts]: {
    ending: 'stalled with no attempts left',
    sentence: 'It has used all its recovery attempts, so 10db did not restart it.',
  },
  [StallOutOfMovesReason.Restarting]: {
    ending: 'is being restarted',
    sentence:
      'You asked 10db to restart it, and it is stopping the run now. If the stop does not finish in 2 minutes, this becomes your ask again.',
  },
};

/** What the card says apart from the stall's own words. */
export interface StallOutOfMovesParts {
  readonly reason: StallOutOfMovesReason;
  /** Set when 10db's own part stalled: the card then says whether the defect was filed. */
  readonly fault: StallFault | null;
  /** The title of the defect task filed for `fault`, or null when none was. */
  readonly defect: string | null;
  /** What the run holds, as fixed text. */
  readonly holds: string;
}

function defectLine(parts: StallOutOfMovesParts): string | null {
  if (parts.fault === null) return null;
  return parts.defect === null
    ? 'This looks like a 10db defect; the report could not be filed here.'
    : `10db filed this as its own defect: ${parts.defect}.`;
}

/** The card's fingerprint: the sweep rewrites the card only when it changes. */
export function stallOutOfMovesFingerprint(stall: Stall, parts: StallOutOfMovesParts): string {
  return [stall.fingerprint, parts.reason, defectLine(parts) ?? '', parts.holds].join('\n');
}

/**
 * The Out of Moves card of a stalled run that will not be restarted again: the Stuck card's detail and
 * closing, with the Out of Moves answers. It closes by `stall_cleared` when the run moves.
 */
export function stallOutOfMovesCard(stall: Stall, parts: StallOutOfMovesParts): FlagInput {
  const detail: StallCardDetail = {
    key: stall.key,
    fingerprint: stallOutOfMovesFingerprint(stall, parts),
    since: stall.since,
    workstreamId: stall.workstreamId,
    batchId: stall.batchId,
    dependencyRunId: stall.dependencyRunId,
    waitingRunIds: [...stall.waitingRunIds],
    // Only a queued run can be in a cycle, and this card is of an active one.
    cycle: null,
  };
  const words = OUT_OF_MOVES_WORDS[parts.reason];
  const fields = outOfMovesFields({
    kind: OutOfMovesKind.Stall,
    more: 1,
    batchId: null,
    workstreamId: stall.workstreamId,
    subject: stall.title,
  });
  const shared = {
    projectId: stall.projectId,
    urgency: Urgency.High,
    closesWhen: { by: 'event', when: { event: 'stall_cleared', key: stall.key } },
    workstreamId: stall.workstreamId,
    title: `Out of moves: ${stall.title} ${words.ending}`,
    body: [
      stall.reason,
      `It has not moved since ${SINCE.format(new Date(stall.since))}.`,
      words.sentence,
      defectLine(parts),
      parts.holds,
    ]
      .filter((part): part is string => part !== null)
      .join('\n\n'),
    foldKey: stall.key,
    refresh: true,
  } as const;
  // The builder already answered: a status keeps the run on the board while its stop is in flight, and a stop
  // that hangs raises the ask again.
  if (parts.reason === StallOutOfMovesReason.Restarting)
    return {
      ...shared,
      tier: CardTier.Status,
      decision: decidedByRule(),
      detail: { [STALL_CARD]: detail },
    };
  // A run that stalled again is often only slow: it shows in Activity, and is the builder's ask (with its
  // push) only if it is still stalled after `STALL.againEscalatesMs`; the sweep closes it first if it moves.
  if (parts.reason === StallOutOfMovesReason.Again)
    return {
      ...shared,
      tier: CardTier.Status,
      decision: decidedByRule(),
      detail: { [STALL_CARD]: detail },
      escalation: outOfMovesEscalation({
        kind: OutOfMovesKind.Stall,
        more: 1,
        batchId: null,
        workstreamId: stall.workstreamId,
        afterMs: STALL.againEscalatesMs,
      }),
    };
  return {
    ...shared,
    tier: CardTier.Ask,
    decision: decidedByBuilder(BuilderOwns.OutOfMoves),
    brief: fields.brief,
    detail: { ...fields.detail, [STALL_CARD]: detail },
    options: fields.options,
  };
}

/**
 * Acts on the builder's answer to a Stuck card. Cancel Run, Cancel Waiting Tasks and Cancel Blocking
 * Run cancel as the Board does (a failure is logged); Retry Dependency retries the failed run the card
 * names; Drop Dependency deletes the one edge of the card's cycle; Abandon Batch abandons its batch,
 * and a refusal throws so the card stays open. Any other card is left alone.
 */
export function createStallCardAnswers(deps: {
  readonly state: StateStore;
  cancel(id: WorkstreamId): Promise<void>;
  retry(id: WorkstreamId): void;
  /** Deletes the edges that make the prerequisite's open dependents wait on it. */
  dropPrerequisite(prerequisiteId: TaskId): void;
  /** Deletes the one edge that makes the task wait on the other. */
  dropDependency(taskId: TaskId, dependsOnId: TaskId): void;
  /** Starts the prerequisite as the Board does, for one whose run was cancelled. */
  startPrerequisite(prerequisiteId: TaskId): void;
  abandon(id: BatchId): void;
  readonly log: Logger;
}): (item: InboxItemDto, answer: InboxAnswer) => void {
  const cancel = (id: WorkstreamId): void => {
    if (isTerminal(getWorkstreamRow(deps.state.db, id).state)) return;
    deps.cancel(id).catch((error: unknown) => {
      deps.log.error({ err: error, workstreamId: id }, 'could not cancel a stuck run');
    });
  };
  return (item, answer) => {
    if (item.kind !== InboxKind.Flag) return;
    const card = stallCardOf(item);
    if (card === null) {
      // A cause card that lists waiting tasks offers the cause answers. A failure card's target is its
      // failed run; an ended-prerequisite card names its prerequisite, and the failed run if it has one.
      if (causeSymptomsOf(item.detail) === null) return;
      const ended = endedPrerequisiteOf(item.detail);
      const failed = ended?.failedRunId ?? item.targets[0]?.workstreamId ?? null;
      const prerequisiteId =
        ended?.prerequisiteTaskId ??
        (failed === null ? null : getWorkstreamRow(deps.state.db, failed).taskId);
      if (prerequisiteId === null) return;
      switch (answer.choice) {
        case CauseChoice.RetryDependency:
          // An unmerged prerequisite finished: there is nothing to run again, and its card offers no Retry.
          if (ended?.unmerged === true) return;
          if (failed !== null) deps.retry(failed);
          else deps.startPrerequisite(prerequisiteId);
          return;
        case CauseChoice.DropDependency:
          deps.dropPrerequisite(prerequisiteId);
          return;
        case CauseChoice.CancelWaiting:
          for (const id of [...waitingChain(deps.state.db, prerequisiteId)].reverse()) cancel(id);
          return;
        default:
          return;
      }
    }
    switch (answer.choice) {
      case StallAction.CancelRun:
        if (card.workstreamId !== null) cancel(card.workstreamId);
        return;
      case StallAction.CancelWaiting:
        for (const id of card.waitingRunIds) cancel(id);
        return;
      case StallAction.RetryDependency:
        if (card.dependencyRunId !== null) deps.retry(card.dependencyRunId);
        return;
      case StallAction.DropDependency:
        if (card.cycle !== null) deps.dropDependency(card.cycle.taskId, card.cycle.dependsOnId);
        return;
      case StallAction.CancelBlocker:
        if (card.cycle !== null) cancel(card.cycle.runId);
        return;
      case StallAction.AbandonBatch:
        if (card.batchId !== null) deps.abandon(card.batchId);
        return;
      case StallAction.KeepWaiting:
        // The card closes with the answer; the sweep holds the stall back until the batch has been
        // quiet for as long again, instead of raising the card at its next look.
        deps.state.write((ctx) => {
          setAppSetting(ctx, stallKeptKey(card.key), ctx.now);
        });
        return;
      default:
        return;
    }
  };
}
