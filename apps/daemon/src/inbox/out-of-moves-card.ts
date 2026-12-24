import {
  BatchId,
  BuilderOwns,
  InboxAnswerRefused,
  isTerminal,
  withBrief,
  WorkstreamId,
  WorkstreamState,
  type CardBrief,
  type InboxAnswer,
  type InboxItemDto,
  type InboxOption,
} from '@10db/contracts';
import { getWorkstreamRow, listWorkstreamPlaces, type DbReader, type Json } from '@10db/db';
import { z } from 'zod';
import type { Logger } from '../log';
import { fitSentence } from './card-words';
import type { StatusEscalation } from './status-escalation';

/** The `detail` key of an out-of-moves card: what stopped, which its answers act on. */
export const OUT_OF_MOVES_DETAIL = 'outOfMoves';

export const OutOfMovesChoice = {
  More: 'Spend More Attempts',
  Change: 'Change the Task',
  Drop: 'Drop It',
} as const;
export type OutOfMovesChoice = (typeof OutOfMovesChoice)[keyof typeof OutOfMovesChoice];

/**
 * What stopped: a batch's ship gate, a run's retries, a run's recovery, a pull request's CI fixes,
 * a run that stalled again after its one restart, or a run that made no changes at all. `unproven` is kept to read the
 * closed cards of an earlier 10db: checks a landed run left open show on its task, and are never a card.
 */
export const OutOfMovesKind = {
  Gate: 'gate',
  Run: 'run',
  Recovery: 'recovery',
  Ci: 'ci',
  Stall: 'stall',
  NothingBuilt: 'nothing_built',
  Unproven: 'unproven',
} as const;
export type OutOfMovesKind = (typeof OutOfMovesKind)[keyof typeof OutOfMovesKind];

/** The kinds a card is still raised for. */
type RaisedKind = Exclude<OutOfMovesKind, 'unproven'>;

/** `outside` is set on a gate card raised because the gate failed twice outside the batch. */
export const OutOfMovesDetail = z.object({
  kind: z.enum(OutOfMovesKind),
  more: z.number().int().positive(),
  batchId: BatchId.nullable(),
  workstreamId: WorkstreamId.nullable(),
  outside: z.boolean().optional(),
});
export type OutOfMovesDetail = z.infer<typeof OutOfMovesDetail>;

function count(n: number, one: string, many: string): string {
  return `${String(n)} ${n === 1 ? one : many}`;
}

function options(input: {
  readonly kind: RaisedKind;
  readonly more: number;
  readonly batchId: BatchId | null;
}): InboxOption[] {
  switch (input.kind) {
    case OutOfMovesKind.Gate:
      return [
        {
          label: OutOfMovesChoice.More,
          description: `Starts up to ${count(input.more, 'more fix task', 'more fix tasks')}, then runs the checks again.`,
        },
        { label: OutOfMovesChoice.Change, description: 'Starts one fix task that gets your note.' },
        { label: OutOfMovesChoice.Drop, description: 'Closes this work without merging it.' },
      ];
    case OutOfMovesKind.Ci:
      return [
        {
          label: OutOfMovesChoice.More,
          description: `Runs the checks again, with up to ${count(input.more, 'more fix', 'more fixes')}.`,
        },
        {
          label: OutOfMovesChoice.Change,
          description: 'The same, and the next fix gets your note.',
        },
        {
          label: OutOfMovesChoice.Drop,
          description: 'Closes the pull request without merging it.',
        },
      ];
    case OutOfMovesKind.Stall:
      return [
        {
          label: OutOfMovesChoice.More,
          description: 'Stops it and starts it once more from where it left off.',
        },
        { label: OutOfMovesChoice.Change, description: 'The same, and your note goes with it.' },
        { label: OutOfMovesChoice.Drop, description: 'Cancels it. Its work so far is kept.' },
      ];
    case OutOfMovesKind.NothingBuilt:
      return [
        {
          label: OutOfMovesChoice.Change,
          description: 'Runs the task again with your note, so it can start on what blocked it.',
        },
        {
          label: OutOfMovesChoice.Drop,
          description:
            input.batchId === null
              ? 'Leaves the task on the Board. Close Task there removes it.'
              : 'Leaves this task on the Board and ships the finished tasks. With none finished, the work ends. Close Task removes it.',
        },
      ];
    case OutOfMovesKind.Run:
    case OutOfMovesKind.Recovery:
      return [
        {
          label: OutOfMovesChoice.More,
          description: `Runs the task again, with up to ${count(input.more, 'more attempt', 'more attempts')}.`,
        },
        {
          label: OutOfMovesChoice.Change,
          description: 'Runs the task again, and your note goes with it.',
        },
        {
          label: OutOfMovesChoice.Drop,
          description:
            input.batchId === null
              ? 'Cancels the task. Its work so far is kept.'
              : 'Leaves this task out and ships the finished tasks. With none finished, cancels it and closes the work.',
        },
      ];
  }
}

/**
 * Change the Task is refused without a note, and Drop It cannot be taken back; the card says both before the
 * click. On a card whose Drop It only leaves the task on the Board, nothing is lost, so it carries no such mark.
 */
function marked(kind: RaisedKind): (option: InboxOption) => InboxOption {
  return (option) => {
    if (option.label === OutOfMovesChoice.Change) return { ...option, needsNote: true };
    if (option.label === OutOfMovesChoice.Drop && kind !== OutOfMovesKind.NothingBuilt)
      return { ...option, undo: 'no' };
    return option;
  };
}

interface Words {
  readonly happened: string;
  readonly did: string;
  readonly yours: string;
  readonly ifLeft: string;
}

/** What the builder is choosing between, never that 10db is done trying: that is no reason to them. */
const TRY_OR_STOP =
  'Another try costs time and money, and stopping leaves this unfinished. Which one is your call.';

const WORDS: Readonly<Record<RaisedKind, Words>> = {
  [OutOfMovesKind.Gate]: {
    happened: "The checks before shipping still fail after 10db's fix tries.",
    did: 'Started fix tasks and ran the checks again after each one.',
    yours: TRY_OR_STOP,
    ifLeft: 'Stays here. Nothing in this batch ships until you answer.',
  },
  [OutOfMovesKind.Run]: {
    happened: 'A task kept failing.',
    did: 'Ran the task again after each failure.',
    yours: TRY_OR_STOP,
    ifLeft: 'Stays here. The task goes no further until you answer.',
  },
  [OutOfMovesKind.Recovery]: {
    happened: '10db could not get a task going again after restarts.',
    did: 'Tried to bring the task back after each restart.',
    yours: TRY_OR_STOP,
    ifLeft: 'Stays here. The task goes no further until you answer.',
  },
  [OutOfMovesKind.Ci]: {
    happened: "A pull request's checks still fail after 10db's fixes.",
    did: 'Started fixes and ran the checks again after each one.',
    yours: TRY_OR_STOP,
    ifLeft: 'Stays here. The pull request stays open and unmerged until you answer.',
  },
  [OutOfMovesKind.Stall]: {
    happened: 'A task stalled again after its one restart.',
    did: 'Restarted it once from where it left off.',
    yours: TRY_OR_STOP,
    ifLeft: 'Closes itself if the task moves again. Until then it waits on you.',
  },
  [OutOfMovesKind.NothingBuilt]: {
    happened: 'A task ended with no changes at all.',
    did: 'Ran the task, and it changed nothing.',
    yours: TRY_OR_STOP,
    ifLeft: 'Stays here. The task goes no further until you answer.',
  },
};

/**
 * The card's options, the detail its answers read, and the brief it opens with. `subject` names the work it is
 * about (a batch's or task's title), when the caller has one.
 */
export function outOfMovesFields(input: {
  readonly kind: RaisedKind;
  /** N in "up to N more". */
  readonly more: number;
  readonly batchId: BatchId | null;
  readonly workstreamId: WorkstreamId | null;
  readonly outside?: boolean;
  /** The card's one sentence when the writer knows more than the kind's own words say. */
  readonly happened?: string;
}): { options: InboxOption[]; detail: Record<string, Json>; brief: CardBrief } {
  const detail: Record<string, Json> = {
    kind: input.kind,
    more: input.more,
    batchId: input.batchId,
    workstreamId: input.workstreamId,
    ...(input.outside === undefined ? {} : { outside: input.outside }),
  };
  const words = WORDS[input.kind];
  return {
    options: options(input).map(marked(input.kind)),
    detail: { [OUT_OF_MOVES_DETAIL]: detail },
    brief: {
      happened: fitSentence(input.happened ?? words.happened),
      yours: words.yours,
      did: [words.did],
      ifLeft: words.ifLeft,
    },
  };
}

/**
 * An out-of-moves card that first shows as a status: if its cause still stands after `afterMs` it becomes the
 * builder's ask in place, with these answers and the detail they read.
 */
export function outOfMovesEscalation(
  input: Parameters<typeof outOfMovesFields>[0] & { readonly afterMs: number },
): StatusEscalation {
  const { options, detail, brief } = outOfMovesFields(input);
  return {
    afterMs: input.afterMs,
    owns: BuilderOwns.OutOfMoves,
    options,
    detail: withBrief(detail, brief, options),
  };
}

/** What the answers do; the daemon passes the shipper's and the runner's moves. */
export interface OutOfMovesMoves {
  readonly db: DbReader;
  /** Allows `more` fix tasks for the batch's gate and ships it again. */
  moreFixes(batchId: BatchId, more: number, forceInside: boolean): void;
  /** Reopens the failed batch with one fix task whose description opens with `note`. */
  fixWithNote(batchId: BatchId, note: string, failure: string): void;
  abandon(batchId: BatchId): void;
  shipWithout(batchId: BatchId, workstreamId: WorkstreamId): void;
  /** `context` is what the card's try-again note held that the builder did not write. */
  retry(id: WorkstreamId, note?: string, context?: string): void;
  cancel(id: WorkstreamId): Promise<void>;
  /**
   * Stops a stalled run and queues it again (`Runner.restartStalled`). Its write replaces the run's
   * restart record, so an answer never clears the record itself.
   */
  restartStalled(
    id: WorkstreamId,
    opts?: { note?: string },
  ): Promise<'restarted' | 'stop_hung' | 'not_active'>;
  /** A stop that did not finish: the run keeps its record and the card comes back. */
  stopHung(id: WorkstreamId): void;
  /** An answer started a stop that has not finished: the run keeps a status card until it does. */
  restarting(id: WorkstreamId): void;
  readonly log: Logger;
}

/**
 * Acts on an out-of-moves card's answer before the inbox records it. A refusal throws, so the card stays
 * open and the builder sees why: Change the Task without a note, and any move the shipper refuses.
 */
export function createOutOfMovesAnswers(
  deps: OutOfMovesMoves,
): (item: InboxItemDto, answer: InboxAnswer, context?: string) => void {
  const cancel = (id: WorkstreamId): void => {
    if (isTerminal(getWorkstreamRow(deps.db, id).state)) return;
    deps.cancel(id).catch((error: unknown) => {
      deps.log.error({ err: error, workstreamId: id }, 'could not cancel a run out of moves');
    });
  };
  /**
   * More and Change on a stalled run's card. The hook is synchronous, so the card closes with the
   * answer; the run keeps a status card while its stop is in flight, and a stop that hangs again marks the
   * record and raises the card again.
   */
  const restart = (id: WorkstreamId, note?: string): void => {
    const pending = deps.restartStalled(id, note === undefined ? {} : { note });
    deps.restarting(id);
    pending
      .then((result) => {
        if (result === 'stop_hung') deps.stopHung(id);
      })
      .catch((error: unknown) => {
        deps.log.error({ err: error, workstreamId: id }, 'could not restart a stalled run');
        deps.stopHung(id);
      });
  };
  /** Drop It on a run's card: leave it out of its batch, or end the batch when nothing else finished. */
  const dropRun = (batchId: BatchId | null, id: WorkstreamId): void => {
    if (batchId === null) {
      cancel(id);
      return;
    }
    const others = listWorkstreamPlaces(deps.db, { batchId }).filter((m) => m.id !== id);
    if (others.some((m) => m.state === WorkstreamState.Done)) {
      deps.shipWithout(batchId, id);
      return;
    }
    // The abandon refuses first, so a refused Drop cancels nothing.
    deps.abandon(batchId);
    cancel(id);
  };
  return (item, answer, context) => {
    // The detail is JSON read back from the database: a boundary, so parse it.
    const parsed = OutOfMovesDetail.safeParse(item.detail?.[OUT_OF_MOVES_DETAIL]);
    if (!parsed.success) return;
    const card = parsed.data;
    const choice = answer.choice;
    if (
      choice !== OutOfMovesChoice.More &&
      choice !== OutOfMovesChoice.Change &&
      choice !== OutOfMovesChoice.Drop
    )
      return;
    const note = answer.note?.trim() ?? '';
    // A try-again note the builder only trimmed holds none of their words, but it still says what to change.
    if (choice === OutOfMovesChoice.Change && note === '' && context === undefined)
      throw new InboxAnswerRefused('Change the Task needs a note saying what to change');
    switch (card.kind) {
      case OutOfMovesKind.Gate: {
        if (card.batchId === null) return;
        if (choice === OutOfMovesChoice.More)
          deps.moreFixes(card.batchId, card.more, card.outside === true);
        else if (choice === OutOfMovesChoice.Change)
          deps.fixWithNote(card.batchId, note, item.body);
        else deps.abandon(card.batchId);
        return;
      }
      case OutOfMovesKind.Run:
      case OutOfMovesKind.Recovery:
      case OutOfMovesKind.NothingBuilt: {
        if (card.workstreamId === null) return;
        if (choice === OutOfMovesChoice.Drop) dropRun(card.batchId, card.workstreamId);
        else deps.retry(card.workstreamId, note === '' ? undefined : note, context);
        return;
      }
      case OutOfMovesKind.Stall: {
        if (card.workstreamId === null) return;
        if (choice === OutOfMovesChoice.More) restart(card.workstreamId);
        else if (choice === OutOfMovesChoice.Change) restart(card.workstreamId, note);
        else cancel(card.workstreamId);
        return;
      }
      case OutOfMovesKind.Unproven:
        // An earlier 10db's card, closed at start: nothing is left for an answer to act on.
        return;
      case OutOfMovesKind.Ci:
        // The pull request's card answers through the CI stop's own moves.
        return;
    }
  };
}
