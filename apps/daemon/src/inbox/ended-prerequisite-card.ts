import {
  BuilderOwns,
  clipText,
  TaskId,
  Urgency,
  WorkstreamId,
  type InboxItemDto,
  type ProjectId,
} from '@10db/contracts';
import {
  findOpenByFoldKey,
  type DbReader,
  type EndedPrerequisite,
  type PrerequisiteEnd,
  type Json,
  type WriteContext,
} from '@10db/db';
import { z } from 'zod';
import { CardTier, decidedByBuilder } from './card-tier';
import {
  CAUSE_LINES_SHOWN,
  CauseChoice,
  CAUSE_SYMPTOMS,
  causeSymptomsOf,
  withCauseOptions,
  withHoldingUp,
  type CauseSymptoms,
} from './cause-detail';
import { FAILED_CARD_KEY_PREFIX } from './failed-card-choices';
import { flagCard, resolveCard } from './service';

/** The fold key prefix of every ended-prerequisite card. */
export const ENDED_PREREQUISITE_KEY_PREFIX = 'prerequisite-ended:';

export const endedPrerequisiteKey = (prerequisiteId: TaskId): string =>
  `${ENDED_PREREQUISITE_KEY_PREFIX}${prerequisiteId}`;

/** The detail key naming what the card is about. */
const ENDED_PREREQUISITE = 'endedPrerequisite';

const EndedPrerequisiteDetail = z.object({
  prerequisiteTaskId: TaskId,
  failedRunId: WorkstreamId.nullable(),
  /** Absent on a card written before it was stored: such a card is a failed or cancelled prerequisite. */
  unmerged: z.boolean().default(false),
});

/** What an ended-prerequisite card is about, read back from the database: a boundary, so it is parsed. */
export function endedPrerequisiteOf(
  detail: Readonly<Record<string, Json>> | null | undefined,
): z.infer<typeof EndedPrerequisiteDetail> | null {
  const parsed = EndedPrerequisiteDetail.safeParse(detail?.[ENDED_PREREQUISITE]);
  return parsed.success ? parsed.data : null;
}

/** The run's stall key, which the card's lines are keyed by (`runStallKey` in `stalls/rules.ts`). */
const runKey = (runId: WorkstreamId): string => `stuck:run:${runId}`;

/** The card title's words for how the prerequisite ended. */
const endedTitle: Readonly<Record<PrerequisiteEnd, string>> = {
  failed: 'failed',
  cancelled: 'was cancelled',
  unmerged: "won't reach the base",
};

const endedBody: Readonly<Record<PrerequisiteEnd, (name: string) => string>> = {
  failed: (name) => `${name} failed, and its failure card is closed.`,
  cancelled: (name) => `${name} was cancelled, so it will never land by itself.`,
  unmerged: (name) =>
    `${name} finished, but its pull request closed without merging or its batch was abandoned, so its work will not reach the base by itself. Drop it to let the waiting tasks go on without it, or cancel what waits.`,
};

/**
 * Raises, in the caller's write, the one card for a prerequisite that ended: its title counts the tasks
 * waiting, its body lists them ("Holding up") and its answers are the cause answers. A repeat that says
 * the same changes nothing, so the pass may call it on every look; one that says more updates the card.
 */
export function raiseEndedPrerequisiteCard(
  ctx: WriteContext,
  input: { readonly projectId: ProjectId; readonly ended: EndedPrerequisite },
): InboxItemDto {
  const { ended } = input;
  const count = ended.waiting.length;
  const name = ended.prerequisite.title;
  const key = endedPrerequisiteKey(ended.prerequisite.id);
  // A line keeps the time it was first listed, so a repeat that says the same writes nothing.
  const earlier = causeSymptomsOf(findOpenByFoldKey(ctx.tx, input.projectId, key)?.detail);
  const listedAt = (runKeyOf: string): string =>
    earlier?.lines.find((l) => l.key === runKeyOf)?.at ?? ctx.now;
  const symptoms: CauseSymptoms = {
    keys: ended.waiting.map((w) => runKey(w.runId)),
    lines: ended.waiting
      .slice(0, CAUSE_LINES_SHOWN)
      .map((w) => ({ key: runKey(w.runId), line: w.title, at: listedAt(runKey(w.runId)) })),
  };
  const detail: Record<string, Json> = {
    [ENDED_PREREQUISITE]: {
      prerequisiteTaskId: ended.prerequisite.id,
      failedRunId: ended.failedRunId,
      unmerged: ended.ended === 'unmerged',
    },
    [CAUSE_SYMPTOMS]: symptoms,
  };
  const title = `"${name}" ${endedTitle[ended.ended]}; ${String(count)} ${count === 1 ? 'task waits' : 'tasks wait'} on it`;
  const body = withHoldingUp(endedBody[ended.ended](name), detail);
  // A finished task is not run again, so an unmerged one offers no Retry: the builder answers for what waits.
  const options = withCauseOptions([], detail).filter(
    (o) => ended.ended !== 'unmerged' || o.label !== CauseChoice.RetryDependency,
  );
  return flagCard(ctx, {
    projectId: input.projectId,
    workstreamId: null,
    tier: CardTier.Ask,
    urgency: Urgency.Normal,
    closesWhen: { by: 'event', when: { event: 'stall_cleared', key } },
    decision: decidedByBuilder(BuilderOwns.OutOfMoves),
    title: clipText(title, 200),
    brief: {
      happened: clipText(title, 200),
      yours:
        'Only you can say whether the task runs again, the waiting tasks go on without it, or they are cancelled.',
      did: ['Kept the waiting tasks queued behind it.'],
      ifLeft: 'The tasks keep waiting here until you answer.',
    },
    body,
    options,
    detail,
    foldKey: key,
  });
}

/** Closes the card in the caller's write as resolved by 10db: nothing waits on its prerequisite any more. */
export function closeEndedPrerequisiteCard(
  ctx: WriteContext,
  card: Pick<InboxItemDto, 'id'>,
  reason: string,
): void {
  resolveCard(ctx, card.id, reason);
}

/** Whether an open card, the failure card or the ended-prerequisite card, speaks for what waits on the task. */
export function prerequisiteHasCard(
  db: DbReader,
  projectId: ProjectId,
  prerequisiteId: TaskId,
): boolean {
  return [`${FAILED_CARD_KEY_PREFIX}${prerequisiteId}`, endedPrerequisiteKey(prerequisiteId)].some(
    (key) => findOpenByFoldKey(db, projectId, key) !== undefined,
  );
}
