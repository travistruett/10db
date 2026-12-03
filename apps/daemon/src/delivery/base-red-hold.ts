import { WorkstreamState as S, type InboxItemId, type ProjectId } from '@10db/contracts';
import { findOpenByFoldKey, listWorkstreamRows, type WriteContext } from '@10db/db';
import { BASE_RED_CARD_KEYS, baseRedKey, localBaseRedCard } from './cards';
import { raiseIn, rewriteIn, withdrawIn } from './context';

// A run whose gate failed only on its base's failures is WAITING_HUMAN with `base_red` and waits on one
// card per project and branch (`specs/2026-11-26-base-red-gate-waits-for-the-base-design.md` §5). It
// releases its claims while held (`runner/claim-yield.ts`), recovery leaves it waiting, and a verify
// with `baseRed` is the card's one turn to gate (`runner/next-action.ts` `keepingVerify`).
// `base-red-resume-rule.ts` is the pure rule for which held run gates next.

/** What the gate that held a run saw on its base branch, for the card's text. */
interface BaseRedSeen {
  /** The base tip the failure was judged against. */
  readonly commit: string;
  /** The base's failures the gate's failures all matched. */
  readonly keys: readonly string[];
  readonly logLink: string | null;
}

/** The run's own states in which it holds its card's turn: it was sent to gate while the base is red. */
const TURN_STATES: readonly S[] = [S.Queued, S.Verifying, S.Running];

/** The runs of the project held on `branch`: waiting, with the base-red action. */
function heldOnBranch(tx: WriteContext['tx'], projectId: ProjectId, branch: string) {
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
  seen: BaseRedSeen | null = null,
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
