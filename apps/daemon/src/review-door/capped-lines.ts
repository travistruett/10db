import type { Readable } from 'node:stream';

/**
 * Splits a stream into lines of at most `maxBytes`, without holding more than that. A longer line is
 * never kept: `onOverlong` is told once for it, and what follows up to its newline is skipped.
 */
export function readCappedLines(
  stream: Readable,
  maxBytes: number,
  onLine: (line: string) => void,
  onOverlong: () => void,
): void {
  let held: Buffer[] = [];
  let heldBytes = 0;
  let skipping = false;
  stream.on('data', (chunk: Buffer) => {
    let rest = chunk;
    while (rest.length > 0) {
      const newline = rest.indexOf(0x0a);
      const piece = newline === -1 ? rest : rest.subarray(0, newline);
      if (!skipping) {
        if (heldBytes + piece.length > maxBytes) {
          held = [];
          heldBytes = 0;
          skipping = true;
          onOverlong();
        } else {
          held.push(piece);
          heldBytes += piece.length;
        }
      }
      if (newline === -1) return;
      if (!skipping) onLine(Buffer.concat(held).toString('utf8'));
      held = [];
      heldBytes = 0;
      skipping = false;
      rest = rest.subarray(newline + 1);
    }
  });
}
