import type { ConversationEntry } from './entry';
import { toolRowWords } from './tool-words';

/** One place the query occurs: the entry's text, and which of its occurrences, counted from 0. */
export interface FindMatch {
  readonly entryId: string;
  readonly occurrence: number;
}

/**
 * What of an entry the builder reads and so can search: their messages, replies, notices and a tool
 * row's title. A call's output stays out, since it is behind a fold the builder has not opened.
 */
function searchableText(entry: ConversationEntry): string | null {
  switch (entry.kind) {
    case 'builder':
    case 'reply':
    case 'divider':
    case 'turn_length':
      return entry.text;
    case 'notice':
      return [entry.text, entry.call, entry.tail].filter((part) => part !== undefined).join(' ');
    case 'tool':
      return toolRowWords(entry.call).name;
    case 'reasoning':
    case 'custom':
      return null;
  }
}

/**
 * Every case-insensitive occurrence of `query` in the entries, in order. It reads the entries, not
 * the page, so an article the windowed list has not mounted is found too.
 */
export function findMatches(
  entries: readonly ConversationEntry[],
  query: string,
): readonly FindMatch[] {
  const needle = query.toLowerCase();
  if (needle === '') return [];
  const out: FindMatch[] = [];
  for (const entry of entries) {
    const text = searchableText(entry)?.toLowerCase();
    if (text === undefined) continue;
    let occurrence = 0;
    for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) {
      out.push({ entryId: entry.id, occurrence });
      occurrence += 1;
    }
  }
  return out;
}
