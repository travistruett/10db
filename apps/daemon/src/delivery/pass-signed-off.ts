import { WorkstreamState, type PassId } from '@10db/contracts';
import {
  getWorkstream,
  listPassTasks,
  listPassTurns,
  listTaskThreadRows,
  type DbReader,
} from '@10db/db';

/** The pass's signed-off pages, in the order they joined it. */
export function signedOffTasks(db: DbReader, passId: PassId) {
  return listPassTasks(db, passId).filter(
    (task) =>
      task.workstreamId !== null &&
      getWorkstream(db, task.workstreamId).state === WorkstreamState.Done,
  );
}

/**
 * Each signed-off page's label and the first line of its first reply in the pass, which says what the
 * agent changed; null for a page whose turns left no reply.
 */
export function signedOffSummaries(
  db: DbReader,
  passId: PassId,
): { readonly title: string; readonly summary: string | null }[] {
  const turns = listPassTurns(db, passId);
  return signedOffTasks(db, passId).map((task) => {
    const own = new Set(turns.filter((t) => t.taskId === task.id).map((t) => t.id));
    const reply = listTaskThreadRows(db, task.id).find(
      (row) => row.kind === 'reply' && row.turnId !== null && own.has(row.turnId),
    );
    const line = reply?.body.trim().split('\n')[0]?.trim() ?? '';
    return { title: task.title, summary: line === '' ? null : line };
  });
}
