import { ConversationItemAuthor, ConversationItemKind, parseItemBody } from '@10db/contracts';
import type { ConversationItemRow } from '@10db/db';
import { HANDOFF_NOTICE, isHandoffRequest } from '../conversation';
import { digestText, type AttachedFileLines } from './brief';

// The hand-off note of a chat: what its session is asked for before a fresh one follows it, and how that note
// reads to the fresh one. The engine decides when it is asked (`conversation/explore-handoff.ts`).

/** What the builder reads in the thread in place of the request. */
export const HANDOFF_SHOWN = 'Writing a hand-off note';

export const HANDOFF_REQUEST = [
  '10db is about to continue this chat in a fresh session. It will see your next reply and the recent messages,',
  'and none of your tool results, the files you read or what you learned from them.',
  '',
  'Write a hand-off note for it now, under these headings:',
  '- Goal',
  '- Decided (and why)',
  '- Open',
  '- Files that matter (a line on each)',
  '- Tried and failed',
  '- Next step',
  '',
  'Write from what you already know: run no tools and change nothing. Reply with the note alone.',
].join('\n');

/** The note's text where no session has answered since it was written; null otherwise. */
function unreadNote(items: readonly ConversationItemRow[]): {
  readonly text: string;
  readonly replies: ReadonlySet<ConversationItemRow>;
} | null {
  const at = items.findLastIndex((item) => {
    if (item.kind !== ConversationItemKind.Message || !isHandoffRequest(item)) return false;
    return parseItemBody(item.kind, item.body).noted === true;
  });
  if (at === -1) return null;
  const replies = new Set<ConversationItemRow>();
  const said: string[] = [];
  let written = false;
  for (const item of items.slice(at + 1)) {
    if (item.kind === ConversationItemKind.Notice) {
      const body = parseItemBody(item.kind, item.body);
      if ('text' in body && body.text === HANDOFF_NOTICE) written = true;
    } else if (
      item.kind === ConversationItemKind.AgentMessage &&
      item.author === ConversationItemAuthor.Agent &&
      !item.partial
    ) {
      // A session that has answered holds the note in its own conversation: later starts read the messages.
      if (written) return null;
      replies.add(item);
      said.push(parseItemBody(item.kind, item.body).text);
    }
  }
  return { text: said.join('\n\n'), replies };
}

/**
 * What a fresh session is told of the chat so far: the note its last session left, whole, with the recent
 * messages; the recent messages alone where no note waits to be read. Empty where nothing was said.
 */
export function freshDigest(
  items: readonly ConversationItemRow[],
  fileLines: AttachedFileLines,
): string {
  const note = unreadNote(items);
  if (note === null) {
    const said = digestText(items, fileLines);
    return said === ''
      ? ''
      : `This chat continues in a fresh session. What was said so far:\n\n${said}`;
  }
  const recent = digestText(
    items.filter((item) => !note.replies.has(item)),
    fileLines,
  );
  return [
    `This chat continues in a fresh session. Your hand-off note:\n\n${note.text}`,
    ...(recent === '' ? [] : [`Recent messages:\n\n${recent}`]),
  ].join('\n\n');
}
