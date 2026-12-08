/** A stretch of text: a fenced block's content, or the words around the blocks. */
export interface Piece {
  readonly block: boolean;
  readonly text: string;
}

/** A run of three backticks or more at the start of a line, then at most a language name. */
const OPENING = /^ {0,3}(`{3,})[^`]*$/;
/** The same run with nothing after it. */
const CLOSING = /^ {0,3}(`{3,})\s*$/;

/** The line that closes the fence opened with `run` backticks, at or after `from`; -1 without one. */
function closingLine(lines: readonly string[], from: number, run: number): number {
  return lines.findIndex(
    (line, index) => index >= from && (CLOSING.exec(line)?.[1]?.length ?? 0) >= run,
  );
}

/**
 * The text split at its fenced blocks, as Markdown reads them: a fence is closed only by a run at
 * least as long as the one that opened it, so a shorter run inside is part of the block. The fences
 * and the blank lines beside a block are dropped. A fence nothing closes stays as typed.
 */
export function fencedBlocks(text: string): readonly Piece[] {
  const lines = text.split('\n');
  const pieces: Piece[] = [];
  let words: string[] = [];
  const endWords = () => {
    const between = words.join('\n').replace(/^\n+|\n+$/g, '');
    if (between !== '') pieces.push({ block: false, text: between });
    words = [];
  };
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    const run = OPENING.exec(line)?.[1]?.length;
    const end = run === undefined ? -1 : closingLine(lines, index + 1, run);
    if (end === -1) {
      words.push(line);
      continue;
    }
    endWords();
    pieces.push({ block: true, text: lines.slice(index + 1, end).join('\n') });
    index = end;
  }
  // Text with no block is itself, its own blank lines kept.
  if (pieces.length === 0) return [{ block: false, text }];
  endWords();
  return pieces;
}
