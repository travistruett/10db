import { PatchHunk } from '../trust';
import type { PatchChange, PatchChunk } from './types';

// What one hunk of a Codex patch does to its file, as text 10db can make itself. The body is cut as Codex's own
// parser cuts it; one it would refuse, or that 10db can't account for line by line, answers null, and the file
// is left to the agent.

const END_OF_FILE = '*** End of File';

/** A line Codex or JavaScript trims to nothing: Codex skips one between two chunks. */
const BLANK = /^[\s\u0085]*$/u;

/** The whole text of a file a patch adds: every line of its body is a `+` line. */
function added(body: readonly string[]): PatchChange | null {
  if (body.length === 0 || body.some((line) => !line.startsWith('+'))) return null;
  return { kind: 'write', content: `${body.map((line) => line.slice(1)).join('\n')}\n` };
}

/**
 * The runs of lines an update replaces. A chunk opens at `@@`, which only the first may go without, and closes
 * at the end-of-file mark. Inside one, an empty line is an empty line of the file. A chunk that only adds lines
 * names no place in the file, so the update is not read.
 */
function replaced(body: readonly string[]): PatchChange | null {
  const chunks: { old: string[]; new: string[] }[] = [];
  let open: { old: string[]; new: string[] } | null = null;
  for (const line of body) {
    if (line === '@@' || line.startsWith('@@ ')) {
      open = { old: [], new: [] };
      chunks.push(open);
      continue;
    }
    if (line === END_OF_FILE) {
      if (open === null) return null;
      open = null;
      continue;
    }
    if (open === null) {
      if (line === '') continue;
      if (chunks.length > 0 || BLANK.test(line)) return null;
      open = { old: [], new: [] };
      chunks.push(open);
    }
    const mark = line.charAt(0);
    const text = line.slice(1);
    if (mark === '' || mark === ' ') {
      open.old.push(text);
      open.new.push(text);
    } else if (mark === '-') open.old.push(text);
    else if (mark === '+') open.new.push(text);
    else return null;
  }
  const placed = (chunk: PatchChunk): boolean => chunk.old.length > 0;
  return chunks.length > 0 && chunks.every(placed) ? { kind: 'lines', chunks } : null;
}

/** What a hunk does to its file, from the lines under its header; null for a delete, a move or a body not read. */
export function patchChange(hunk: PatchHunk, body: readonly string[]): PatchChange | null {
  // Codex cuts a patch at line feeds and drops the carriage return before one, which 10db's reader keeps.
  if (body.some((line) => line.includes('\r'))) return null;
  switch (hunk) {
    case PatchHunk.Add:
      return added(body);
    case PatchHunk.Update:
      return replaced(body);
    case PatchHunk.Delete:
    case PatchHunk.Move:
      return null;
  }
}
