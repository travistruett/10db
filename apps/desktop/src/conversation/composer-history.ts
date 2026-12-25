import { isFromAgent, type ConversationItemDto } from '@10db/contracts';

// Recalling what the builder sent, as a shell's history does: ↑ walks back through the messages sent in
// this conversation, newest first, ↓ walks forward and ends on what was typed before the walk began.

/** Where a walk stands: `index` into the history (0 is the newest), and the text typed before it began. */
export interface HistoryWalk {
  readonly index: number;
  readonly draft: string;
}

/** One step: the walk after it (null once it is over) and the text the input now holds. */
export interface HistoryStep {
  readonly walk: HistoryWalk | null;
  readonly text: string;
}

/** The fields of a conversation item that the history reads. */
export type HistorySource = Pick<ConversationItemDto, 'kind'> & {
  readonly text?: string;
  readonly purpose?: string | undefined;
};

/** The messages the builder sent, newest first, one for a run of the same text. */
export function sentHistory(items: readonly HistorySource[]): readonly string[] {
  const history: string[] = [];
  for (const item of items.toReversed()) {
    if (item.kind !== 'message' || item.purpose !== undefined) continue;
    const text = item.text?.trim() ?? '';
    if (text === '' || isFromAgent(text) || history.at(-1) === text) continue;
    history.push(text);
  }
  return history;
}

/** ↑: the next older message, starting a walk from the typed `text`; null at the oldest or with no history. */
export function walkBack(
  walk: HistoryWalk | null,
  history: readonly string[],
  text: string,
): HistoryStep | null {
  const index = walk === null ? 0 : walk.index + 1;
  const recalled = history[index];
  if (recalled === undefined) return null;
  return { walk: { index, draft: walk?.draft ?? text }, text: recalled };
}

/** ↓: the next newer message, and past the newest the draft from before the walk; null when not walking. */
export function walkForward(
  walk: HistoryWalk | null,
  history: readonly string[],
): HistoryStep | null {
  if (walk === null) return null;
  const recalled = history[walk.index - 1];
  if (recalled === undefined) return { walk: null, text: walk.draft };
  return { walk: { index: walk.index - 1, draft: walk.draft }, text: recalled };
}

/** Esc: the draft from before the walk; null when not walking. */
export function walkAbandoned(walk: HistoryWalk | null): HistoryStep | null {
  return walk === null ? null : { walk: null, text: walk.draft };
}
