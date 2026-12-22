// React's debug data holds what a page's server code read: every value given to a server component, awaited or
// logged, shown on the page or not. A page takes no click until the data has come, but it needs only its shape. So
// the shape is passed (rows, references, the names of fields) and each value in it is blanked.
//
// The data is React's row format: a row's number in hex, a colon, a letter for its kind (none for a plain value), then
// JSON up to a newline, or a length, a comma and that many bytes. The format is React's to change. Whatever is not
// known here is held back: a page may then stay still, and no value gets out.

/** The kinds that give their length: a long text (T), and the kinds of bytes. */
const LENGTH_KINDS = 'TAOobUSsLlGgMmV';
const LENGTH_HEAD = new RegExp(`^([0-9a-f]*:[${LENGTH_KINDS}])([0-9a-f]+),$`);
const LINE_HEAD = new RegExp(`^([0-9a-f]*:)[^${LENGTH_KINDS}]$`);
const PART_OF_HEAD = new RegExp(`^[0-9a-f]*(?::(?:[${LENGTH_KINDS}][0-9a-f]*)?)?$`);
/** Two numbers in hex and three marks fit well within it. */
const LONGEST_HEAD = 40;
/** The longest row kept until its end has come. React leaves out a text of over a million characters. */
const LONGEST_ROW = 32 * 1024 * 1024;

/**
 * A name as code writes one, or a place in a list. React refers to a value by the names that lead to it, so those stay.
 * Any other name may be a value itself (records kept by email address or by id) and is blanked too.
 */
const NAME =
  '(?:(?:aria|data)-[a-z-]{1,40}|(?=[\\w$]{1,40}(?::|$))[A-Za-z_$]+(?:\\d{1,2}[A-Za-z_$]*)?|\\d{1,4})';
const IS_NAME = new RegExp(`^${NAME}$`);
/** A string that is React's own and not a value: an element's mark, a reference to a row, or a value with no content. */
const IS_REFERENCE = new RegExp(
  `^\\$(?:[L@]?[0-9a-f]+(?::${NAME})*|undefined|NaN|-?Infinity|-0)?$`,
);

function blank(value: unknown): unknown {
  if (typeof value === 'string') return IS_REFERENCE.test(value) ? value : '';
  if (typeof value === 'number') return 0;
  if (typeof value === 'boolean') return false;
  if (Array.isArray(value)) return value.map(blank);
  if (typeof value !== 'object' || value === null) return null;
  return Object.fromEntries(
    Object.entries(value).map(([name, held], at) => [
      IS_NAME.test(name) ? name : `_${String(at)}`,
      blank(held),
    ]),
  );
}

/** `json` with its values blanked; null when it can't be read. */
function blankJson(json: string): string | null {
  try {
    return JSON.stringify(blank(JSON.parse(json)));
  } catch {
    // Not JSON, or nested too deep to walk.
    return null;
  }
}

/** What may be passed of a row that ends at a newline: null to hold the whole row back, `onUnknown` told if its kind is new. */
function blankLine(row: string, onUnknown: () => void): string | null {
  // A value that never comes.
  if (row === '') return row;
  const kind = row.slice(0, 1);
  const body = row.slice(1);
  switch (kind) {
    // The server's clock.
    case 'N':
      return /^\d+(?:\.\d+)?$/.test(body) ? row : null;
    // A component that runs in the browser: its script's address and name, which the page has too.
    case 'I':
      return row;
    // An error's text is not marked as React's other strings are, so nothing of it is looked at.
    case 'E':
      return 'E{"digest":"","name":"Error","message":"","stack":[],"env":""}';
    // What a row is about, and what the server waited for.
    case 'D':
    case 'J': {
      const blanked = blankJson(body);
      return blanked === null ? null : `${kind}${blanked}`;
    }
    // What the server wrote to its own console.
    case 'W':
      return null;
    default:
      if (/[{["\dtfn-]/.test(kind)) return blankJson(row) ?? '""';
      onUnknown();
      return null;
  }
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
      const [, kind, length] = LENGTH_HEAD.exec(head) ?? [];
      if (kind !== undefined && length !== undefined) {
        skipping = Number.parseInt(length, 16);
        // React reads no row of no length at the end of a message, and bytes come in eights at most.
        passed.push(kind.endsWith('T') ? `${kind}1, ` : `${kind}8,${'\0'.repeat(8)}`);
        head = '';
      } else if (head.length > LONGEST_HEAD || !PART_OF_HEAD.test(head)) lose();
    }
    return Buffer.from(passed.join(''), 'utf8');
  };
}
