import {
  BatchId,
  BuilderOwns,
  clipText,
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
 * What ran out of moves: a batch's ship gate, a run's retries, a run's recovery, a pull request's CI fixes,
 * a run that stalled again after its one restart, a run
 * that made no changes at all, or a landed run whose checks fix tasks could not prove.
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

/**
 * Why a landed run's checks are still open: the fix tasks are spent, the fix task was cancelled or its row is
 * gone, every open check is a measurement 10db timed at landing and found not met, or a measurement is open
 * among other checks once the change has landed.
 */
export const UnprovenWhy = {
  RoundsSpent: 'rounds_spent',
  FixCancelled: 'fix_cancelled',
  FixMissing: 'fix_missing',
  Measured: 'measured',
  OpenAtLanding: 'open_at_landing',
} as const;
export type UnprovenWhy = (typeof UnprovenWhy)[keyof typeof UnprovenWhy];

/**
 * One landed run's open checks on the project's unproven card, with the words its reason needs. The row's own
 * answers act on `workstreamId`; `note` is what 10db found for the check, ready to print.
 */
export const UnprovenRow = z.object({
  workstreamId: WorkstreamId,
  taskTitle: z.string(),
  why: z.enum(UnprovenWhy),
  /** The count of a spent budget; null for every other reason. */
  attempts: z.number().int().nonnegative().nullable(),
  criteria: z.array(z.object({ criterion: z.string(), note: z.string() })),
});
export type UnprovenRow = z.infer<typeof UnprovenRow>;

/**
 * `outside` is set on a gate card raised because the gate failed twice outside the batch. `rows` is set on an
 * unproven card, one row per landed run; a card with none names its one run in `workstreamId`.
 */
export const OutOfMovesDetail = z.object({
  kind: z.enum(OutOfMovesKind),
  more: z.number().int().positive(),
  batchId: BatchId.nullable(),
  workstreamId: WorkstreamId.nullable(),
  outside: z.boolean().optional(),
  rows: z.array(UnprovenRow).optional(),
});
export type OutOfMovesDetail = z.infer<typeof OutOfMovesDetail>;

function count(n: number, one: string, many: string): string {
  return `${String(n)} ${n === 1 ? one : many}`;
}

function options(input: {
  readonly kind: OutOfMovesKind;
  readonly more: number;
  readonly batchId: BatchId | null;
}): InboxOption[] {
  switch (input.kind) {
    case OutOfMovesKind.Gate:
      return [
        {
          label: OutOfMovesChoice.More,
          description: `Files up to ${count(input.more, 'more fix task', 'more fix tasks')}`,
        },
        { label: OutOfMovesChoice.Change, description: 'Files one fix task with your note' },
        { label: OutOfMovesChoice.Drop, description: 'Gives up the work; nothing is merged' },
      ];
    case OutOfMovesKind.Ci:
      return [
        {
          label: OutOfMovesChoice.More,
          description: `Runs the failed checks again, with up to ${count(input.more, 'more fix', 'more fixes')}`,
        },
        {
          label: OutOfMovesChoice.Change,
          description: 'The same, and the next fix carries your note',
        },
        { label: OutOfMovesChoice.Drop, description: 'Closes the pull request' },
      ];
    case OutOfMovesKind.Stall:
      return [
        {
          label: OutOfMovesChoice.More,
          description: 'Stops it and starts it once more from its handoff',
        },
        { label: OutOfMovesChoice.Change, description: 'The same, with your note in its brief' },
        { label: OutOfMovesChoice.Drop, description: 'Cancels the run' },
      ];
    case OutOfMovesKind.NothingBuilt:
      return [
        {
          label: OutOfMovesChoice.Change,
          description:
            'Runs the task again with your note, so the next run can start on what blocked this one',
        },
        {
          label: OutOfMovesChoice.Drop,
          description:
            input.batchId === null
              ? 'Leaves the failed task on the Board. Use Close Task there to remove it.'
              : 'Leaves this task on the Board and ships any finished tasks. With none finished, the batch ends. Use Close Task to remove the failed task.',
        },
      ];
    case OutOfMovesKind.Unproven:
      return [
        {
          label: OutOfMovesChoice.More,
          description:
            'Files one new fix task for the open checks of each change answered; the landed change stays',
        },
        {
          label: OutOfMovesChoice.Change,
          description: 'Files one new fix task with your note for each; the landed change stays',
        },
        {
          label: OutOfMovesChoice.Drop,
          description:
            'Removes these checks from the task and every task in its fix chain; the change stays landed',
        },
      ];
    case OutOfMovesKind.Run:
    case OutOfMovesKind.Recovery:
      return [
        {
          label: OutOfMovesChoice.More,
          description: `Runs the task again, with up to ${count(input.more, 'more attempt', 'more attempts')}`,
        },
        { label: OutOfMovesChoice.Change, description: 'Runs the task again with your note' },
        {
          label: OutOfMovesChoice.Drop,
          description:
            input.batchId === null
              ? "Cancels the task's run"
              : 'Leaves this task out and ships the finished tasks; with none finished, cancels it and gives up the work',
        },
      ];
  }
}

/** Change the Task is refused without a note, and Drop It cannot be taken back; the card says both before the click. */
function marked(option: InboxOption): InboxOption {
  if (option.label === OutOfMovesChoice.Change) return { ...option, needsNote: true };
  if (option.label === OutOfMovesChoice.Drop) return { ...option, undo: 'no' };
  return option;
}

interface Words {
  readonly happened: string;
  readonly did: string;
  readonly yours: string;
  readonly ifLeft: string;
}

const SPEND_OR_DROP =
  'More tries cost money and time, and giving up drops work, so only you can say which. 10db will not spend more on its own.';

const WORDS: Readonly<Record<Exclude<OutOfMovesKind, 'unproven'>, Words>> = {
  [OutOfMovesKind.Gate]: {
    happened: "10db used up its fix tries on the batch's ship gate",
    did: 'Filed fix tasks and ran the gate again after each one.',
    yours: SPEND_OR_DROP,
    ifLeft: 'Stays here. Nothing in this batch ships until you answer.',
  },
  [OutOfMovesKind.Run]: {
    happened: '10db used up its retries on a run that kept failing',
    did: 'Ran the task again as often as its limits allow.',
    yours: SPEND_OR_DROP,
    ifLeft: 'Stays here. The task goes no further until you answer.',
  },
  [OutOfMovesKind.Recovery]: {
    happened: '10db could not recover a run after restarts',
    did: 'Tried to bring the run back after each restart.',
    yours: SPEND_OR_DROP,
    ifLeft: 'Stays here. The task goes no further until you answer.',
  },
  [OutOfMovesKind.Ci]: {
    happened: "10db used up its fixes on a pull request's failing checks",
    did: 'Started fix sessions and reran the checks as often as its limits allow.',
    yours: SPEND_OR_DROP,
    ifLeft: 'Stays here. The pull request stays open and unmerged until you answer.',
  },
  [OutOfMovesKind.Stall]: {
    happened: 'A run stalled again after its one restart',
    did: 'Restarted the run once from its latest handoff.',
    yours: SPEND_OR_DROP,
    ifLeft: 'Closes itself if the run moves again; until then it waits on you.',
  },
  [OutOfMovesKind.NothingBuilt]: {
    happened: 'A run ended with no changes at all',
    did: 'Ran the task and found it changed nothing.',
    yours: SPEND_OR_DROP,
    ifLeft: 'Stays here. The task goes no further until you answer.',
  },
};

/** What a landed run's card says: only a spent budget names a count, since no other reason has one. */
function unprovenWords(why: UnprovenWhy, attempts: number | null): Words {
  const after = attempts === null ? '' : ` after ${count(attempts, 'attempt', 'attempts')}`;
  const reason: Readonly<Record<UnprovenWhy, Pick<Words, 'happened' | 'did'>>> = {
    [UnprovenWhy.RoundsSpent]: {
      happened: `Landed, but still unproven${after}`,
      did: `Filed fix tasks; the checks are still unproven${after}.`,
    },
    [UnprovenWhy.FixCancelled]: {
      happened: 'Landed. The fix task for its unproven checks was cancelled',
      did: 'Filed a fix task. It was cancelled.',
    },
    [UnprovenWhy.FixMissing]: {
      happened: 'Landed. The fix task for its unproven checks no longer exists',
      did: 'Filed a fix task, which is no longer on the board.',
    },
    [UnprovenWhy.Measured]: {
      happened: 'Landed, but a measured check is not met',
      did: 'Measured the change when it landed; filed no fix task.',
    },
    [UnprovenWhy.OpenAtLanding]: {
      happened: 'Landed, but some checks are not proven',
      did: 'Checked the change after it landed; filed no fix task.',
    },
  };
  return {
    ...reason[why],
    yours:
      'The change stays landed. Only you can say whether to file a fix task for these checks or drop them.',
    ifLeft: 'The change stays landed and these checks stay unproven. No run waits on this card.',
  };
}

/**
 * The card's options, the detail its answers read, and the brief it opens with. `subject` names the work it is
 * about (a batch's or task's title), when the caller has one.
 */
export function outOfMovesFields(input: {
  readonly kind: OutOfMovesKind;
  /** N in "up to N more". */
  readonly more: number;
  readonly batchId: BatchId | null;
  readonly workstreamId: WorkstreamId | null;
  readonly outside?: boolean;
  readonly subject?: string;
  /** Why an unproven card's checks are open; `attempts` is the count of a spent budget. */
  readonly unproven?: { readonly why: UnprovenWhy; readonly attempts: number | null };
}): { options: InboxOption[]; detail: Record<string, Json>; brief: CardBrief } {
  const detail: Record<string, Json> = {
    kind: input.kind,
    more: input.more,
    batchId: input.batchId,
    workstreamId: input.workstreamId,
    ...(input.outside === undefined ? {} : { outside: input.outside }),
  };
  const subject = input.subject === undefined ? '' : `: ${input.subject}`;
  const words =
    input.kind === OutOfMovesKind.Unproven
      ? unprovenWords(
          input.unproven?.why ?? UnprovenWhy.OpenAtLanding,
          input.unproven?.attempts ?? null,
        )
      : WORDS[input.kind];
  return {
    options: options(input).map(marked),
    detail: { [OUT_OF_MOVES_DETAIL]: detail },
    brief: {
      happened: clipText(`${words.happened}${subject}`, 200),
      yours: words.yours,
      did: [words.did],
      ifLeft: words.ifLeft,
    },
  };
}

/** The first line of a row's body, above its open checks. */
function unprovenLead(why: UnprovenWhy, attempts: number | null): string {
  switch (why) {
    case UnprovenWhy.RoundsSpent:
      return `The change is landed. 10db filed fix tasks for these checks, and they are still unproven${attempts === null ? '' : ` after ${String(attempts)} attempts`}:`;
    case UnprovenWhy.FixCancelled:
      return 'The change is landed. The fix task for these checks was cancelled, so they are still unproven:';
    case UnprovenWhy.FixMissing:
      return 'The change is landed. The fix task for these checks is no longer on the board, so they are still unproven:';
    case UnprovenWhy.Measured:
      return 'The change is landed. These measurements are not met by the numbers 10db took when it landed:';
    case UnprovenWhy.OpenAtLanding:
      return 'The change is landed. These checks are not proven, or 10db could not time a measurement among them:';
  }
}

/** The longest a task title runs in a row's heading. */
const ROW_TITLE_ROOM = 80;

/** The question the unproven card asks: the one open check, or how many checks wait. */
function unprovenTitle(rows: readonly UnprovenRow[], checks: number): string {
  const only = rows.length === 1 && checks === 1 ? rows[0]?.criteria[0]?.criterion : undefined;
  return `Did this work? ${only === undefined ? `${count(checks, 'check', 'checks')} on landed work` : clipText(only, ROW_TITLE_ROOM)}`;
}

/**
 * The project's unproven card, written from its rows: the title counts the open checks, the body lists each
 * run with its checks, and the detail carries the rows its answers act on. A card re-written after a row is
 * answered or added says only what stands now.
 */
export function unprovenCardFields(rows: readonly UnprovenRow[]): {
  title: string;
  body: string;
  options: InboxOption[];
  detail: Record<string, Json>;
  brief: CardBrief;
} {
  const checks = rows.reduce((n, row) => n + row.criteria.length, 0);
  const fields = outOfMovesFields({
    kind: OutOfMovesKind.Unproven,
    more: 1,
    batchId: null,
    workstreamId: null,
  });
  const words = rows.map((row) => unprovenWords(row.why, row.attempts));
  const first = words[0] ?? unprovenWords(UnprovenWhy.OpenAtLanding, null);
  const stored: Record<string, Json> = {
    kind: OutOfMovesKind.Unproven,
    more: 1,
    batchId: null,
    workstreamId: null,
    rows: rows.map((row) => ({
      workstreamId: row.workstreamId,
      taskTitle: row.taskTitle,
      why: row.why,
      attempts: row.attempts,
      criteria: row.criteria.map((c) => ({ criterion: c.criterion, note: c.note })),
    })),
  };
  return {
    title: unprovenTitle(rows, checks),
    body: rows
      .map((row) =>
        [
          clipText(row.taskTitle, ROW_TITLE_ROOM),
          unprovenLead(row.why, row.attempts),
          ...row.criteria.map((c) => `- ${c.criterion}: ${c.note}`),
        ].join('\n'),
      )
      .join('\n\n'),
    options: fields.options,
    detail: { [OUT_OF_MOVES_DETAIL]: stored },
    brief: {
      happened: clipText(
        `${count(checks, 'check is', 'checks are')} still unproven on landed work, ${count(rows.length, 'change', 'changes')}`,
        200,
      ),
      yours: first.yours,
      did: [...new Set(words.map((w) => w.did))].slice(0, 3).map((line) => clipText(line, 200)),
      ifLeft: first.ifLeft,
    },
  };
}

/**
 * What an open unproven card becomes once `picks` are answered: the same card without those rows, as the fields
 * `updateInboxItem` takes. Null when the answer settles the whole card (no picks, or every row picked), or
 * the card is not an unproven card with rows.
 */
export function unprovenCardAfter(
  card: Pick<InboxItemDto, 'detail'>,
  picks: readonly string[] | undefined,
): { title: string; body: string; detail: Record<string, Json> } | null {
  const parsed = OutOfMovesDetail.safeParse(card.detail?.[OUT_OF_MOVES_DETAIL]);
  if (
    !parsed.success ||
    parsed.data.kind !== OutOfMovesKind.Unproven ||
    parsed.data.rows === undefined ||
    picks === undefined ||
    picks.length === 0
  )
    return null;
  const remaining = parsed.data.rows.filter((row) => !picks.includes(row.workstreamId));
  if (remaining.length === 0 || remaining.length === parsed.data.rows.length) return null;
  const fields = unprovenCardFields(remaining);
  return {
    title: fields.title,
    body: fields.body,
    detail: { ...card.detail, ...withBrief(fields.detail, fields.brief, fields.options) },
  };
}

/** The runs an unproven card's answers act on: its rows, or the one run a card with none names. */
export function unprovenRunsOf(card: OutOfMovesDetail): readonly WorkstreamId[] {
  if (card.rows !== undefined) return card.rows.map((row) => row.workstreamId);
  return card.workstreamId === null ? [] : [card.workstreamId];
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
  /**
   * Files one fix task for the landed run's open checks, with `note` or the attempt line, and counts it as the
   * next round. It refuses when no check is open, so the card stays.
   */
  fixUnproven(id: WorkstreamId, note: string | null): void;
  /** Takes the landed run's open checks off every task of its fix chain. */
  dropUnproven(id: WorkstreamId): void;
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
      case OutOfMovesKind.Unproven: {
        // An answer with picks acts on those rows; one without acts on every row.
        const runs = unprovenRunsOf(card);
        const picks = answer.picks ?? [];
        const unknown = picks.find((pick) => !runs.some((id) => id === pick));
        if (unknown !== undefined)
          throw new InboxAnswerRefused('That change is no longer on this card');
        const chosen = picks.length === 0 ? runs : runs.filter((id) => picks.includes(id));
        const refusals: InboxAnswerRefused[] = [];
        for (const id of chosen) {
          try {
            if (choice === OutOfMovesChoice.More) deps.fixUnproven(id, null);
            else if (choice === OutOfMovesChoice.Change) deps.fixUnproven(id, note);
            else deps.dropUnproven(id);
          } catch (error) {
            // A row with nothing left to prove is moot beside the others; the answer fails only when every row is.
            if (!(error instanceof InboxAnswerRefused)) throw error;
            refusals.push(error);
          }
        }
        const [refused] = refusals;
        if (refused !== undefined && refusals.length === chosen.length) throw refused;
        return;
      }
      case OutOfMovesKind.Ci:
        // The pull request's card answers through the CI stop's own moves.
        return;
    }
  };
}
