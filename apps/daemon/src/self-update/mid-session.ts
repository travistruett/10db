import { PassCopyState, PassState } from '@10db/contracts';
import { countMidSession, listLivePasses, listPassTurns, type DbReader } from '@10db/db';

/**
 * What a restart would cut off, as a count: the lanes, gates and batches in the database
 * (`countMidSession`), the delivery jobs queued or running, and the shaping conversations with a
 * turn under way. A queued ship, checkout return or cleanup is a job before it is any row, so the
 * database alone says nothing of it; a shape session is no workstream, and a quit mid-turn would
 * cut off the answer the builder is waiting on.
 *
 * A lane waiting on a card with a live session counts, unless `waitingOnCard` is false: it runs
 * nothing, and recovery parks it on its card again after a restart. A drain leaves it out, so one
 * unanswered card does not hold the install and every lane behind it until the builder answers.
 */
export function midSessionWork(
  db: DbReader,
  jobs: { pending(): number },
  shapes: { turnsInProgress(): number },
  opts: { readonly waitingOnCard?: boolean } = {},
): number {
  return countMidSession(db, opts) + jobs.pending() + shapes.turnsInProgress();
}

/** How long after the builder last used an open pass an update still waits for it. */
export const PASS_IN_USE_MS = 15 * 60_000;

/**
 * The open passes the builder used in the last `PASS_IN_USE_MS`: opened, or a page's turn sent, ready,
 * opened or answered. A restart stops a pass's app under the builder, so such a pass holds an update
 * through its wait, as a lane waiting on a card does, and stops counting once the drain begins, so it
 * never holds a drain: one would stop the pass's own next turn. A pass left open for hours never holds
 * an update for good.
 */
export function passesInUse(db: DbReader, now: Date): number {
  const since = now.getTime() - PASS_IN_USE_MS;
  return listLivePasses(db).filter((pass) => {
    if (pass.state !== PassState.Open) return false;
    const times = [
      pass.openedAt,
      ...listPassTurns(db, pass.id).flatMap((turn) => [
        turn.startedAt,
        turn.readyAt,
        turn.openedAt,
        turn.answeredAt,
      ]),
    ];
    return times.some((at) => at !== null && Date.parse(at) >= since);
  }).length;
}

/** The copy states in which a pass's copy is on its way to ready and a restart would throw the work away. */
const COPY_ON_ITS_WAY: readonly PassCopyState[] = [
  PassCopyState.Making,
  PassCopyState.SettingUp,
  PassCopyState.Starting,
];

/**
 * The open passes whose copy is being made, set up or started. A restart drops a running setup session and
 * restores the copy, so an update waits for such a copy to reach ready or fail before it drains.
 */
export function passCopiesOnTheirWay(db: DbReader): number {
  return listLivePasses(db).filter(
    (pass) => pass.state === PassState.Open && COPY_ON_ITS_WAY.includes(pass.copy.state),
  ).length;
}
