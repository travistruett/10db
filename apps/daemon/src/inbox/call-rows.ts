import { visibleLine } from '@10db/contracts';

/**
 * What an answer approves, drawn as one block of lines in a card of its own kind: a skipped call, a host.
 * Each row is the thing whole (a command, a call and every input of it, a host), with an optional dimmed note
 * under it; `note` on the block is the one reason all rows share, said once above it.
 */
const BLOCK_ROWS_DETAIL = 'blockRows';
const BLOCK_NOTE_DETAIL = 'blockNote';
/** Text that belongs with the block and stays above the answers: before it (a held run's reason) and after it. */
const BLOCK_HEAD_DETAIL = 'blockHead';
export const BLOCK_TAIL_DETAIL = 'blockTail';

/** The text a card's block stands under, when it has one. */
export function blockHeadOf(detail: Readonly<Record<string, unknown>> | null): string | null {
  const head = detail?.[BLOCK_HEAD_DETAIL];
  return typeof head === 'string' ? head : null;
}

/** Whether a card draws a block of at least one row. */
export function hasBlockRows(detail: Readonly<Record<string, unknown>> | null): boolean {
  const rows = detail?.[BLOCK_ROWS_DETAIL];
  return Array.isArray(rows) && rows.length > 0;
}

export interface BlockRow {
  readonly text: string;
  readonly note: string | null;
}

/**
 * The detail of a card whose block is `rows`. Rows that share one reason say it once as the block's note;
 * rows whose reasons differ keep each under its own row.
 */
export function blockDetail(
  rows: readonly BlockRow[],
  tail: string | null = null,
  head: string | null = null,
): Record<string, string | { text: string; note: string | null }[]> {
  const notes = new Set(rows.map((row) => row.note));
  const [only] = [...notes];
  const shared = notes.size === 1 && typeof only === 'string' ? only : null;
  return {
    [BLOCK_ROWS_DETAIL]: rows.map((row) => ({
      text: row.text,
      note: shared === null ? row.note : null,
    })),
    ...(shared === null ? {} : { [BLOCK_NOTE_DETAIL]: shared }),
    ...(head === null ? {} : { [BLOCK_HEAD_DETAIL]: head }),
    ...(tail === null ? {} : { [BLOCK_TAIL_DETAIL]: tail }),
  };
}

/** A tool call's inputs, one `name: value` line each, every hidden character shown. */
export function inputLines(input: Readonly<Record<string, unknown>>): string[] {
  return Object.entries(input).map(([name, value]) => {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    return `${visibleLine(name)}: ${visibleLine(text)}`;
  });
}
