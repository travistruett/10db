import {
  InboxKind,
  TaskStatus,
  WorkstreamState as S,
  type InboxAnswer,
  type InboxItemDto,
  type InboxItemId,
  type ProjectId,
  type TaskId,
} from '@10db/contracts';
import {
  clearLease,
  findOpenByFoldKey,
  getInboxItem,
  getTask,
  insertFollowUpTask,
  listAnsweredByFoldKey,
  listEvidence,
  listOpenByFoldKeyPrefix,
  listWorkstreamRows,
  patchWorkstream,
  transitionWorkstream,
  updateInboxItem,
  type DbReader,
  type WorkstreamRow,
  type WriteContext,
} from '@10db/db';
import { keyWords } from './gate-failure-keys';
import { onTurnHeldAgain, type HeldRun } from './base-red-resume-rule';
import {
  BASE_RED_CARD_KEYS,
  BASE_RED_DETAIL,
  BASE_RED_FIX_CHOICE,
  BASE_RED_KEY_PREFIX,
  baseRedDetailOf,
  baseRedKey,
  localBaseRedCard,
} from './cards';
import { raiseIn, rewriteIn, withdrawIn } from './context';

// A run whose gate failed only on its base's failures is WAITING_HUMAN with `base_red` and waits on one
// card per project and branch (`specs/2026-11-26-base-red-gate-waits-for-the-base-design.md` §5). It
// releases its claims while held (`runner/claim-yield.ts`), recovery leaves it waiting, and a verify
// with `baseRed` is the card's one turn to gate (`runner/next-action.ts` `keepingVerify`).
// `base-red-resume-rule.ts` is the pure rule for which held run gates next; `base-red-resume.ts` is the
// timer that reads each card's tip and applies it; the runner applies a turn's outcome through
// `afterTurnPassed` and `afterTurnHeldAgain` here.

/** What a gate that failed only on its base branch's failures holds the run for. */
export interface BaseRedHold {
  readonly branch: string;
  /** The base tip the failure was judged against. */
  readonly commit: string;
  /** The base's failures the gate's failures all matched. */
  readonly keys: readonly string[];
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

/** A run held on a red base, with its action narrowed. */
export type HeldRow = WorkstreamRow & {
  readonly nextAction: Extract<WorkstreamRow['nextAction'], { kind: 'base_red' }>;
};

/** The runs of the project held on `branch`: waiting, with the base-red action. */
export function heldOnBranch(tx: DbReader, projectId: ProjectId, branch: string): HeldRow[] {
  return listWorkstreamRows(tx, { states: [S.WaitingHuman] }).flatMap((run) =>
    run.projectId === projectId &&
    run.nextAction.kind === 'base_red' &&
    run.nextAction.branch === branch
      ? [{ ...run, nextAction: run.nextAction }]
      : [],
  );
}

/**
 * The run gating in its turn on the project's card for `branch`, or null when the turn is free. A turn
 * names the card it was granted on, which may be closed since and raised again, so it is matched by the
 * branch that card was raised for.
 */
export function turnOn(tx: DbReader, projectId: ProjectId, branch: string): WorkstreamRow | null {
  return (
    listWorkstreamRows(tx, { states: TURN_STATES }).find((run) => {
      if (run.projectId !== projectId || run.nextAction.kind !== 'verify') return false;
      const card = run.nextAction.baseRed;
      return (
        card !== undefined && baseRedDetailOf(getInboxItem(tx, card).detail)?.branch === branch
      );
    }) ?? null
  );
}

/**
 * The project and branch of every open base-red card, read from what each was raised with. The resume
 * timer brings each in line, so a card whose last run left it without a turn's outcome (cancelled, or a
 * turn that ended with no base to judge) is withdrawn there and no exit needs a hook of its own.
 */
export function openBaseRedCards(
  tx: DbReader,
): { readonly projectId: ProjectId; readonly branch: string }[] {
  return listOpenByFoldKeyPrefix(tx, BASE_RED_KEY_PREFIX).flatMap((card) => {
    const branch = baseRedDetailOf(getInboxItem(tx, card.id).detail)?.branch;
    return branch === undefined ? [] : [{ projectId: card.projectId, branch }];
  });
}

/**
 * The card the builder answered with File Fix Task whose task is still open. Their choice stands, so no
 * other card is raised for the branch while it does: the held runs keep waiting on the answered one.
 */
function answeredCard(tx: DbReader, projectId: ProjectId, key: string): InboxItemId | undefined {
  return listAnsweredByFoldKey(tx, projectId, key).find((card) => {
    const task = baseRedDetailOf(card.detail)?.fixTaskId;
    return task !== undefined && getTask(tx, task).status === TaskStatus.Open;
  })?.id;
}

/** Whether `taskId` is a task File Fix Task filed for `branch`: the base's failures are its own to fix. */
export function fixesBase(
  tx: DbReader,
  projectId: ProjectId,
  branch: string,
  taskId: TaskId,
): boolean {
  return listAnsweredByFoldKey(tx, projectId, baseRedKey(projectId, branch)).some(
    (card) => baseRedDetailOf(card.detail)?.fixTaskId === taskId,
  );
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
  seen: Pick<BaseRedHold, 'commit' | 'keys'> | null = null,
): InboxItemId | null {
  const key = baseRedKey(projectId, branch);
  const open = findOpenByFoldKey(write.tx, projectId, key);
  const held = heldOnBranch(write.tx, projectId, branch);
  if (held.length === 0) {
    if (open !== undefined && turnOn(write.tx, projectId, branch) !== null) return open.id;
    withdrawIn(write, projectId, [key]);
    return null;
  }
  if (open === undefined) {
    const answered = answeredCard(write.tx, projectId, key);
    if (answered !== undefined) return answered;
  }
  const first = held[0];
  const keys = seen?.keys ?? [...new Set(held.flatMap((run) => run.nextAction.keys))];
  // A run stores only the first failures, so the count the card was last given stands for the rest.
  const cut = seen === null && held.some((run) => run.nextAction.keys.length >= BASE_RED_CARD_KEYS);
  const counted =
    cut && open !== undefined
      ? (baseRedDetailOf(getInboxItem(write.tx, open.id).detail)?.total ?? 0)
      : 0;
  const card = localBaseRedCard({
    projectId,
    branch,
    commit: seen?.commit ?? first?.nextAction.heldAt ?? '',
    keys,
    total: Math.max(keys.length, counted),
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
  const openOrAnswered = (): InboxItemId | undefined =>
    findOpenByFoldKey(write.tx, row.projectId, key)?.id ??
    answeredCard(write.tx, row.projectId, key);
  if (openOrAnswered() === undefined)
    raiseIn(
      write,
      row.projectId,
      localBaseRedCard({ ...hold, projectId: row.projectId, waiting: 1 }),
    );
  const inboxId = openOrAnswered();
  if (inboxId === undefined) throw new BaseRedCardError(key);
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

/** A held run as the resume rule reads it: its last gate is its newest gate evidence. */
export function asHeldRun(tx: DbReader, row: HeldRow): HeldRun & { readonly row: HeldRow } {
  const gates = listEvidence(tx, row.id).filter((evidence) => evidence.kind === 'gate');
  const lastGateAt = gates.at(-1)?.createdAt ?? row.updatedAt;
  return { id: row.id, lastGateAt, keys: row.nextAction.keys, row };
}

/** Sends a held run back to gate: in the card's turn (`baseRed`), or released with a bare verify. */
export function sendToGate(write: WriteContext, row: HeldRow, turn: boolean, reason: string): void {
  transitionWorkstream(write, row.id, {
    to: S.Queued,
    fence: null,
    patch: {
      nextAction: turn ? { kind: 'verify', baseRed: row.nextAction.inboxId } : { kind: 'verify' },
    },
    reason,
  });
}

/** Moves a held run's `heldAt` to `tip`, with no gate: the base at `tip` fails every one of its keys. */
export function moveHeldAt(write: WriteContext, row: HeldRow, tip: string): void {
  patchWorkstream(write, row.id, null, { nextAction: { ...row.nextAction, heldAt: tip } });
}

/**
 * A turn's gate passed: every other run held on the card goes to gate, released from it, and the card
 * is withdrawn.
 */
export function afterTurnPassed(write: WriteContext, projectId: ProjectId, branch: string): void {
  // Every held run's evidence is read before any is sent, so a row that can't be read fails the write.
  const held = heldOnBranch(write.tx, projectId, branch).map((row) => asHeldRun(write.tx, row));
  for (const run of held)
    sendToGate(write, run.row, false, `${branch} passed another held task's gate`);
  // None waits now, and the turn that passed is leaving the card.
  withdrawIn(write, projectId, [baseRedKey(projectId, branch)]);
}

/**
 * A turn's gate was held again on `keys` at `tip`: each other run whose keys are all among them waits on
 * at `tip` with no gate of its own.
 */
export function afterTurnHeldAgain(
  write: WriteContext,
  projectId: ProjectId,
  branch: string,
  tip: string,
  keys: readonly string[],
): void {
  const held = heldOnBranch(write.tx, projectId, branch).map((row) => asHeldRun(write.tx, row));
  for (const run of onTurnHeldAgain(held, keys)) moveHeldAt(write, run.row, tip);
  syncBaseRedCards(write, projectId, branch);
}

/**
 * File Fix Task on a base-red card files one task to fix the branch, from the oldest run held on it, in the
 * answer's own write. Answers whether it filed one; any other card or answer is left alone.
 */
export function applyBaseRedAnswer(
  write: WriteContext,
  item: InboxItemDto,
  answer: InboxAnswer,
): boolean {
  if (item.kind !== InboxKind.Flag || answer.choice !== BASE_RED_FIX_CHOICE) return false;
  const seen = baseRedDetailOf(item.detail);
  if (seen === null) return false;
  // The one run held on the card may be gating in its turn.
  const source =
    heldOnBranch(write.tx, item.projectId, seen.branch)[0] ??
    turnOn(write.tx, item.projectId, seen.branch);
  if (source === null) return false;
  const keys = seen.keys.map((key) => `- ${keyWords(key)}`).join('\n');
  const fix = insertFollowUpTask(write, source.taskId, {
    title: `${seen.branch} passes its checks again`,
    description: `${seen.branch} fails its checks on its own, and tasks wait on it without a fix attempt. Its failures:\n${keys}\n\nWhen ${seen.branch} changes, 10db runs a waiting task's checks again by itself.`,
    acceptanceCriteria: [`The checks pass on ${seen.branch} with none of these failures`],
  });
  const { total, ...rest } = seen;
  updateInboxItem(write, item.id, {
    detail: {
      ...item.detail,
      [BASE_RED_DETAIL]: { ...rest, ...(total === undefined ? {} : { total }), fixTaskId: fix.id },
    },
  });
  return true;
}
