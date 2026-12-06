import {
  AssumptionOutcome,
  InboxKind,
  type AssumptionDto,
  type WorkstreamId,
} from '@10db/contracts';
import {
  assumptionOfCard,
  openItemsForWorkstream,
  unheldAnswersOfRun,
  type DbReader,
} from '@10db/db';

/**
 * The question of a run that assumed nothing (a one-way door or an access question) asked since `since`
 * (the start of the session whose turn is ending), never one of an earlier session: its open card first,
 * else an answer that came in before the run reached its turn end. Undefined when it asked none.
 */
export function unassumedQuestionOf(
  db: DbReader,
  id: WorkstreamId,
  since: string,
): AssumptionDto | undefined {
  for (const item of openItemsForWorkstream(db, id)) {
    if (item.kind !== InboxKind.Question) continue;
    const row = assumptionOfCard(db, item.id);
    if (row?.assumed === null && row.outcome === AssumptionOutcome.Open && row.createdAt >= since)
      return row;
  }
  return unheldAnswersOfRun(db, id).find((a) => a.createdAt >= since);
}
