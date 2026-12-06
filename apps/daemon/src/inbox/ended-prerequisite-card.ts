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
  type Json,
  type WriteContext,
} from '@10db/db';
import { z } from 'zod';
import { CardTier, decidedByBuilder } from './card-tier';
import {
  CAUSE_LINES_SHOWN,
  CAUSE_SYMPTOMS,
  causeSymptomsOf,
  withCauseOptions,
  withHoldingUp,
  type CauseSymptoms,
} from './cause-detail';
import { FAILED_CARD_KEY_PREFIX } from './failed-card';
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
    },
    [CAUSE_SYMPTOMS]: symptoms,
  };
  const title = `"${name}" ${ended.ended === 'cancelled' ? 'was cancelled' : 'failed'}; ${String(count)} ${count === 1 ? 'task waits' : 'tasks wait'} on it`;
  const body = withHoldingUp(
    ended.ended === 'cancelled'
      ? `${name} was cancelled, so it will never land by itself.`
      : `${name} failed, and its failure card is closed.`,
    detail,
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
    options: withCauseOptions([], detail),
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
