import { WorkstreamState as S, type InboxItemId, type ProjectId } from '@10db/contracts';
import {
  clearLease,
  findOpenByFoldKey,
  listWorkstreamRows,
  transitionWorkstream,
  type WorkstreamRow,
  type WriteContext,
} from '@10db/db';
import { BASE_RED_CARD_KEYS, baseRedKey, localBaseRedCard } from './cards';
import { raiseIn, rewriteIn, withdrawIn } from './context';

/** What a gate that failed only on its base branch's failures holds the run for. */
export interface BaseRedHold {
  readonly branch: string;
  /** The base tip the failure was judged against. */
  readonly commit: string;
  /** The base's failures the gate's failures all matched. */
  readonly keys: readonly string[];
  readonly logLink: string | null;
  readonly reason: string;
}

/** The card a hold raised was not found open right after: the hold writes nothing. */
export class BaseRedCardError extends Error {
  override readonly name = 'BaseRedCardError';
  constructor(foldKey: string) {
    super(`the base-red card ${foldKey} is not open`);
  }
}

/** The run's own states in which it holds its card's turn: it was sent to gate while the base is red. */
const TURN_STATES: readonly S[] = [S.Queued, S.Verifying, S.Running];

/** The runs of the project held on `branch`: waiting, with the base-red action. */
export function heldOnBranch(tx: WriteContext['tx'], projectId: ProjectId, branch: string) {
  return listWorkstreamRows(tx, { states: [S.WaitingHuman] }).flatMap((run) =>
    run.projectId === projectId &&
    run.nextAction.kind === 'base_red' &&
    run.nextAction.branch === branch
      ? [{ ...run, nextAction: run.nextAction }]
      : [],
  );
}

/** The runs gating in their turn on the card `inboxId`, the card's other reason to stay open. */
function gatingOn(tx: WriteContext['tx'], projectId: ProjectId, inboxId: InboxItemId): number {
  return listWorkstreamRows(tx, { states: TURN_STATES }).filter(
    (run) =>
      run.projectId === projectId &&
      run.nextAction.kind === 'verify' &&
      run.nextAction.baseRed === inboxId,
  ).length;
}

/**
 * Brings the project's card for `branch` in line with the runs that wait on it: the count in its title,
 * and the failures the waiting runs were held for. It is raised when a run waits and none exists, and
 * withdrawn when none waits and none gates in its turn. Answers the card's id, null once withdrawn.
 */
export function syncBaseRedCards(
  write: WriteContext,
  projectId: ProjectId,
  branch: string,
  seen: Pick<BaseRedHold, 'commit' | 'keys' | 'logLink'> | null = null,
): InboxItemId | null {
  const key = baseRedKey(projectId, branch);
  const open = findOpenByFoldKey(write.tx, projectId, key);
  const held = heldOnBranch(write.tx, projectId, branch);
  if (held.length === 0) {
    if (open !== undefined && gatingOn(write.tx, projectId, open.id) > 0) return open.id;
    withdrawIn(write, projectId, [key]);
    return null;
  }
  const first = held[0];
  const keys = seen?.keys ?? [...new Set(held.flatMap((run) => run.nextAction.keys))];
  const card = localBaseRedCard({
    projectId,
    branch,
    commit: seen?.commit ?? first?.nextAction.heldAt ?? '',
    keys: keys.slice(0, BASE_RED_CARD_KEYS),
    logLink: seen?.logLink ?? null,
    waiting: held.length,
  });
  if (open === undefined) raiseIn(write, projectId, card);
  else rewriteIn(write, projectId, card);
  return findOpenByFoldKey(write.tx, projectId, key)?.id ?? null;
}

/**
 * Parks a run whose gate failed only on its base's failures, in one write: it waits on the project's one
 * card for the branch (raised here when none is open), counts no attempt, and lets go of its lease.
 * The caller has stored the gate's evidence as for a fix.
 */
export function holdOnBase(
  write: WriteContext,
  row: WorkstreamRow,
  fence: number | null,
  hold: BaseRedHold,
): InboxItemId {
  const key = baseRedKey(row.projectId, hold.branch);
  if (findOpenByFoldKey(write.tx, row.projectId, key) === undefined)
    raiseIn(
      write,
      row.projectId,
      localBaseRedCard({ ...hold, projectId: row.projectId, waiting: 1 }),
    );
  const card = findOpenByFoldKey(write.tx, row.projectId, key);
  if (card === undefined) throw new BaseRedCardError(key);
  const inboxId = card.id;
  transitionWorkstream(write, row.id, {
    to: S.WaitingHuman,
    fence,
    patch: {
      nextAction: {
        kind: 'base_red',
        inboxId,
        heldAt: hold.commit,
        branch: hold.branch,
        keys: hold.keys.slice(0, BASE_RED_CARD_KEYS),
      },
      currentSessionId: null,
    },
    reason: hold.reason,
  });
  clearLease(write, row.id);
  syncBaseRedCards(write, row.projectId, hold.branch, hold);
  return inboxId;
}
