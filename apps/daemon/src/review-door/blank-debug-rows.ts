import { z } from 'zod';

// React's debug data holds what a page's server code read: every value given to a server component, awaited or
// logged, shown on the page or not. A page takes no click until the data has come, but it needs only its shape. So
// the shape is passed (rows, references, React's own names) and every value and every name of the app's is blanked.
//
// The data is React's row format: a row's number in hex, a colon, a letter for its kind (none for a plain value), then
// JSON up to a newline, or a length, a comma and that many bytes. The format is React's to change. Whatever is not
// known here is held back: a page may then stay still, and no value gets out.

/** The kinds that give their length: a long text (T), and the kinds of bytes. */
const LENGTH_KINDS = 'TAOobUSsLlGgMmV';
const LENGTH_HEAD = new RegExp(`^([0-9a-f]*:)[${LENGTH_KINDS}]([0-9a-f]+),$`);
const LINE_HEAD = new RegExp(`^([0-9a-f]*:)[^${LENGTH_KINDS}]$`);
const PART_OF_HEAD = new RegExp(`^[0-9a-f]*(?::(?:[${LENGTH_KINDS}][0-9a-f]*)?)?$`);
/** Two numbers in hex and three marks fit well within it. */
const LONGEST_HEAD = 40;
/** React's reader counts a length in 32 bits. */
const LONGEST_LENGTH = 0x7f_ff_ff_ff;
/** The longest row kept until its end has come. React leaves out a text of over a million characters. */
const LONGEST_ROW = 32 * 1024 * 1024;

/**
 * The names React itself writes: of a component, a wait, a time and an element. Any other name is the app's, and may be a
 * value too: records are often kept by user name, email address or id.
 */
const REACT_NAMES = 'name|key|env|owner|stack|props|awaited|value|start|end|time|type|_owner';
const IS_REACT_NAME = new RegExp(`^(?:${REACT_NAMES})$`);
/**
 * A string that is React's own and not a value: an element's mark, a reference to a row, or a value that is not there. A
 * reference that goes on through one of the app's names is blanked as a value is, since that name is not passed.
 */
const IS_REFERENCE = new RegExp(`^\\$(?:[L@]?[0-9a-f]+(?::(?:${REACT_NAMES}))*|undefined)?$`);
/** The address of a browser component's scripts and its name in them, as the bundler writes them. */
const BrowserComponent = z.array(z.union([z.string(), z.number(), z.array(z.string())]));

function blank(value: unknown): unknown {
  if (typeof value === 'string') return IS_REFERENCE.test(value) ? value : '';
  if (typeof value === 'number') return 0;
  if (typeof value === 'boolean') return false;
  if (Array.isArray(value)) return value.map(blank);
  if (typeof value !== 'object' || value === null) return null;
  return Object.fromEntries(
    Object.entries(value).map(([name, held], at) => [
      IS_REACT_NAME.test(name) ? name : `_${String(at)}`,
      blank(held),
    ]),
  );
}

/** `json` as it is read; undefined when it can't be. */
function readJson(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return undefined;
  }
}

/** `json` with its values blanked; null when it can't be read. */
function blankJson(json: string): string | null {
  const value = readJson(json);
  if (value === undefined) return null;
  try {
    return JSON.stringify(blank(value));
  } catch {
    // Nested too deep to walk.
    return null;
  }
}

/** What may be passed of a row that ends at a newline, null for nothing. `onUnknown` is told of one it can't read. */
function blankLine(row: string, onUnknown: () => void): string | null {
  const kind = /^[A-Z]/.test(row) ? row.slice(0, 1) : '';
  const body = row.slice(kind.length);
  switch (kind) {
    case '': {
      // An empty one is a value that never comes.
      if (body === '') return body;
      const blanked = blankJson(body);
      if (blanked === null) onUnknown();
      // The page waits for this row, and an empty text will do.
      return blanked ?? '""';
    }
    // What a row is about, and what the server waited for.
    case 'D':
    case 'J': {
      const blanked = blankJson(body);
      if (blanked !== null) return `${kind}${blanked}`;
      break;
    }
    // A component that runs in the browser. The page has its script's address and its name too.
    case 'I':
      if (BrowserComponent.safeParse(readJson(body)).success) return row;
      break;
    // The server's clock.
    case 'N':
      if (/^\d+(?:\.\d+)?$/.test(body)) return row;
      break;
    // An error's text is not marked as React's other strings are, so nothing of it is looked at.
    case 'E':
      return 'E{"digest":"","name":"Error","message":"","stack":[],"env":""}';
    // What the server wrote to its own console. The page waits for none of it.
    case 'W':
      return null;
    default:
  }
  onUnknown();
  return null;
}

/**
 * Takes one stream of debug data as it comes, cut anywhere, and gives back what may be passed of it. Once it can't tell
 * where a row starts it gives nothing more. `onUnknown` is told, once, of the first thing it doesn't know.
 */
export function createRowBlanker(onUnknown: () => void): (bytes: Buffer) => Buffer {
  let head = '';
  /** The row being read, once its head says it ends at a newline. */
  let line: { start: string; pieces: Buffer[]; bytes: number } | null = null;
  /** Bytes still to come of a row that gave its length. */
  let skipping = 0;
  let lost = false;
  let told = false;
  const tell = (): void => {
    if (!told) onUnknown();
    told = true;
  };
  const lose = (): void => {
    lost = true;
    line = null;
    tell();
  };

  return (bytes) => {
    const passed: string[] = [];
    let at = 0;
    while (at < bytes.length && !lost) {
      if (skipping > 0) {
        const skipped = Math.min(skipping, bytes.length - at);
        skipping -= skipped;
        at += skipped;
        continue;
      }
      if (line !== null) {
        const newline = bytes.indexOf(0x0a, at);
        const piece = bytes.subarray(at, newline < 0 ? bytes.length : newline);
        line.pieces.push(piece);
        line.bytes += piece.length;
        at += piece.length + 1;
        if (line.bytes > LONGEST_ROW) lose();
        else if (newline >= 0) {
          const blanked = blankLine(Buffer.concat(line.pieces).toString('utf8'), tell);
          if (blanked !== null) passed.push(`${line.start}${blanked}\n`);
          line = null;
        }
        continue;
      }
      head += String.fromCharCode(bytes[at] ?? 0);
      const start = LINE_HEAD.exec(head)?.[1];
      if (start !== undefined) {
        // The byte after the colon is the row's own.
        line = { start, pieces: [], bytes: 0 };
        head = '';
        continue;
      }
      at += 1;
      const [, number, length] = LENGTH_HEAD.exec(head) ?? [];
      if (number !== undefined && length !== undefined) {
        skipping = Number.parseInt(length, 16);
        if (skipping > LONGEST_LENGTH) lose();
        else passed.push(`${number}""\n`);
        head = '';
      } else if (head.length > LONGEST_HEAD || !PART_OF_HEAD.test(head)) lose();
    }
    return Buffer.from(passed.join(''), 'utf8');
  };
}
