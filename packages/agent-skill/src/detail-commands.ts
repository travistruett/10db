import {
  briefOf,
  CARD_CLOSES_ITSELF,
  InboxItemId,
  InboxState,
  isDismissable,
  RECOMMENDATION_REASON_DETAIL,
} from '@10db/contracts';
import { z } from 'zod';
import { InboxCardView, TaskDetailView } from './api-views';
import { usageOf } from './command-specs';
import { taskId, type CommandDeps } from './commands';
import { TendbError } from './errors';
import { outOfMovesOf } from './out-of-moves-summary';
import { parkedOf } from './parked';
import { principleDifferencesOf } from './principle-differences';
import { onlyProjectByRef, projectWithId } from './project-ref';
import { printTaskBoard } from './task-board';
import { printTaskProgress } from './task-progress';

const TASK_USAGE = usageOf('task');
const INBOX_USAGE = usageOf('inbox');
const INBOX_ITEM_USAGE = usageOf('inbox-item');

export async function read<S extends z.ZodType>(
  deps: CommandDeps,
  path: string,
  schema: S,
): Promise<z.output<S>> {
  const parsed = schema.safeParse(await deps.api('GET', path));
  if (!parsed.success) {
    throw new TendbError(
      `GET ${path} answered something this skill doesn't understand: ${parsed.error.message}`,
    );
  }
  return parsed.data;
}

const print = (deps: CommandDeps, value: unknown): void => {
  deps.out(JSON.stringify(value, null, 2));
};

/** The whole task as it is printed: whether it is parked, never the column's ID. */
function wholeTaskOf(task: z.output<typeof TaskDetailView>) {
  const { id, projectId, status, boardStatus, boardColumnId, ...text } = task;
  const parked = parkedOf({ status, boardStatus, boardColumnId });
  return { id, projectId, status, boardStatus, parked, ...text };
}

/** The one view of a task each flag prints in place of the whole task. */
const TASK_VIEWS = new Map([
  ['--progress', printTaskProgress],
  ['--board', printTaskBoard],
]);

/**
 * Prints one task whole as JSON; with `--progress` what it waits on and its latest run, or with `--board`
 * what it carries and what holds its start. Reads only.
 */
export async function taskCommand(args: readonly string[], deps: CommandDeps): Promise<void> {
  const [ref, flag, ...extra] = args;
  const view = flag === undefined ? undefined : TASK_VIEWS.get(flag);
  const unsupported = flag !== undefined && view === undefined;
  if (TASK_VIEWS.has(ref ?? '') || unsupported || extra.length > 0)
    throw new TendbError(`usage: ${TASK_USAGE}`);
  const id = taskId(ref, TASK_USAGE);
  if (view !== undefined) {
    await view(id, deps);
    return;
  }
  try {
    print(deps, wholeTaskOf(await read(deps, `/tasks/${id}`, TaskDetailView)));
  } catch (e) {
    if (e instanceof TendbError && e.status === 404)
      throw new TendbError(`No task ${id}. Run context to list the open ones.`);
    throw e;
  }
}

export const openCards = (deps: CommandDeps) =>
  read(deps, '/inbox?state=OPEN', z.array(InboxCardView));

/** What a card with no options takes, as the short list's last column says it. */
function withoutOptions(card: InboxCardView): string {
  const takes = isDismissable(card)
    ? '(dismiss)'
    : card.detail?.[CARD_CLOSES_ITSELF] === true
      ? '(closes itself)'
      : '(no choices)';
  const differences = principleDifferencesOf(card);
  if (differences === null) return takes;
  // Dismissing applies nothing, so what the app holds is said beside it.
  return differences.some((d) => d.appAction !== null)
    ? `${takes} (principle actions in the app)`
    : `${takes} (principles too long to apply)`;
}

/** A card as the detail reads print it: named fields only, never its `detail`. */
function cardOf(card: InboxCardView) {
  const { detail, targets, ...shown } = card;
  const reason = z.string().safeParse(detail?.[RECOMMENDATION_REASON_DETAIL]);
  return {
    ...shown,
    recommendationReason: reason.success ? reason.data : null,
    brief: briefOf({ detail }),
    closesItself: detail?.[CARD_CLOSES_ITSELF] === true,
    dismissible: card.state === InboxState.Open && isDismissable(card),
    workstreamIds: [...new Set(targets.map((t) => t.workstreamId))],
    outOfMoves: outOfMovesOf(card),
    principleDifferences: principleDifferencesOf(card),
  };
}

async function printCard(deps: CommandDeps, raw: string): Promise<void> {
  if (!InboxItemId.safeParse(raw).success)
    throw new TendbError(`${raw} isn't an Inbox card id (inb_…). Run inbox to list open cards.`);
  const byId = (card: InboxCardView) => card.id === raw;
  // A closed card is in no open list; only a miss reads the whole Inbox.
  const card =
    (await openCards(deps)).find(byId) ??
    (await read(deps, '/inbox', z.array(InboxCardView))).find(byId);
  if (!card)
    throw new TendbError(
      `No Inbox card ${raw} in any project 10db shows (an archived project's cards are left out). Run inbox to list the open ones.`,
    );
  const { id, name } = await projectWithId(deps, card.projectId);
  print(deps, { project: { id, name }, card: cardOf(card) });
}

/**
 * The open Inbox as a short tab-separated list; with `--project`, one project's open cards whole as
 * JSON; with a card's id, that card. Reads only.
 */
export async function inboxCommand(args: readonly string[], deps: CommandDeps): Promise<void> {
  const [first, second] = args;
  if (first === undefined) {
    for (const card of await openCards(deps)) {
      deps.out(
        [
          card.id,
          card.kind,
          card.title.slice(0, 120),
          card.options.map((o) => o.label).join(' | ') || withoutOptions(card),
        ].join('\t'),
      );
    }
    return;
  }
  if (first === '--project') {
    if (second === undefined || args.length > 2) throw new TendbError(`usage: ${INBOX_USAGE}`);
    const { id, name } = await onlyProjectByRef(deps, second);
    const cards = (await openCards(deps)).filter((card) => card.projectId === id);
    print(deps, { project: { id, name }, cards: cards.map(cardOf) });
    return;
  }
  if (args.length > 1) throw new TendbError(`usage: ${INBOX_USAGE}`);
  await printCard(deps, first);
}

/** `inbox <inboxId>` by its other name. */
export async function inboxItemCommand(args: readonly string[], deps: CommandDeps): Promise<void> {
  const [id] = args;
  if (id === undefined || args.length > 1) throw new TendbError(`usage: ${INBOX_ITEM_USAGE}`);
  await printCard(deps, id);
}
