import type { ProjectId, WorkstreamId } from '@10db/contracts';
import {
  endedPrerequisites,
  getInboxItem,
  getWorkstreamRow,
  listOpenByFoldKeyPrefix,
  type EndedPrerequisite,
} from '@10db/db';
import type { StateStore } from '../events';
import {
  closeEndedPrerequisiteCard,
  ENDED_PREREQUISITE_KEY_PREFIX,
  endedPrerequisiteKey,
  openFailedCardFor,
  raiseEndedPrerequisiteCard,
} from '../inbox';
import { isStopDue } from '../team';

export const ENDED_PREREQUISITE_RESOLVED_REASON =
  'Nothing waits on that task any more: it was retried or started, or the tasks were released';

/**
 * Raises, rewrites or closes the project's prerequisite cards; returns the runs now listed on any cause card.
 *
 * A prerequisite that ended has one card for what waits on it: its open failure card when it failed and
 * that card is open (the stall sweep lists the runs there), else its own ended-prerequisite card. A card's
 * lines are rebuilt from the store on every pass, so a task that stopped waiting leaves it, and the card
 * closes once nothing waits.
 */
export function settlePrerequisiteCards(
  state: StateStore,
  projectId: ProjectId,
): ReadonlySet<WorkstreamId> {
  const { db } = state;
  const listed = new Set<WorkstreamId>();
  const own: EndedPrerequisite[] = [];
  for (const ended of endedPrerequisites(db, projectId)) {
    const onFailureCard =
      ended.ended === 'failed' &&
      ended.failedRunId !== null &&
      openFailedCardFor(db, getWorkstreamRow(db, ended.failedRunId)) !== undefined;
    // 10db is still deciding what to do about it, so what waits on it is not stuck.
    const undecided = ended.failedRunId !== null && isStopDue(db, ended.failedRunId);
    if (!onFailureCard && !undecided) own.push(ended);
    for (const run of ended.waiting) listed.add(run.runId);
  }
  const wanted = new Set(own.map((ended) => endedPrerequisiteKey(ended.prerequisite.id)));
  const stale = listOpenByFoldKeyPrefix(db, ENDED_PREREQUISITE_KEY_PREFIX).filter(
    (card) => card.projectId === projectId && !wanted.has(card.foldKey),
  );
  if (own.length === 0 && stale.length === 0) return listed;
  state.write((ctx) => {
    for (const ended of own) raiseEndedPrerequisiteCard(ctx, { projectId, ended });
    for (const card of stale)
      closeEndedPrerequisiteCard(
        ctx,
        getInboxItem(ctx.tx, card.id),
        ENDED_PREREQUISITE_RESOLVED_REASON,
      );
  });
  return listed;
}
