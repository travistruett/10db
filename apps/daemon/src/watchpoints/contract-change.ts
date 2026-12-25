import { WatchpointChange } from '@10db/contracts';
import { diffLines, type DiffLine } from './diff-lines';

const EXPORT =
  /^\s*export\s+(?:declare\s+)?(?:const|let|function|class|type|interface|enum)\s+(\w+)/;
const EXPORT_LIST = /^\s*export\s*(?:type\s*)?\{([^}]*)\}/;
const FIELD = /^\s*(?:readonly\s+)?['"]?(\w+)['"]?(\?)?\s*:/;
const LITERAL = /^\s*['"]([^'"]+)['"],?\s*$/;
function exportedNames(text: string): string[] {
  const named = EXPORT.exec(text)?.[1];
  if (named !== undefined) return [named];
  const list = EXPORT_LIST.exec(text)?.[1];
  return list === undefined
    ? []
    : list
        .split(',')
        .map((n) => (n.split(/\s+as\s+/).pop() ?? '').trim())
        .filter((n) => n !== '');
}

/**
 * What a change to a TypeScript contract file (zod schemas, interfaces, `as const` objects) does to those who depend on
 * it. Additive is earned narrowly: a file of pure additions where each added declaration is a wholly new export or a new
 * optional field (`?:` or `.optional()`). Any removed line makes the file at most unknown, and risky where a rule sees
 * it (an export, field, enum member or literal gone, or a field that stopped being optional). Anything else is unknown.
 */
export function classifyContract(file: {
  readonly status: string;
  readonly path: string;
  readonly patch: string;
  readonly clipped: boolean;
}): WatchpointChange {
  if (!file.path.endsWith('.ts') || /\.(?:test|spec)\.ts$/.test(file.path)) {
    return WatchpointChange.Unknown;
  }
  if (file.status === 'D') return WatchpointChange.Risky;
  if (file.clipped) return WatchpointChange.Unknown;
  const lines = diffLines(file.patch);
  const added = lines.filter((l) => l.sign === '+');
  const removed = lines.filter((l) => l.sign === '-');
  if (removed.length > 0) return removedVerdict(added, removed);
  return additionsVerdict(file.status, added);
}

const BLANK = /^\s*(?:$|\/\/|\/\*|\*|import\b)/;
const CLOSING = /^\s*[})\]]/;
/** Declarations TypeScript merges or overloads by name, so a new one may change one that already exists. */
const MERGEABLE =
  /^\s*export\s+(?:declare\s+)?(?:abstract\s+)?(?:interface|class|enum|function|namespace)\b/;

/** Whether the brackets of some lines close what they open, and no line closes something it didn't open. */
function balanced(texts: readonly string[]): boolean {
  let depth = 0;
  for (const ch of texts.join('\n')) {
    if (ch === '{' || ch === '(' || ch === '[') depth += 1;
    else if (ch === '}' || ch === ')' || ch === ']') depth -= 1;
    if (depth < 0) return false;
  }
  return depth === 0;
}

/** Whether a field line makes its own value optional: not one nested in it, nor one a comment names. */
function isOptionalField(text: string): boolean {
  const field = FIELD.exec(text);
  if (field === null) return false;
  if (field[2] === '?') return true;
  let value = text
    .slice(field[0].length)
    .replace(/(['"`])(?:\\.|(?!\1).)*\1/g, '')
    .replace(/\/\/.*/, '');
  for (let before = ''; before !== value;) {
    before = value;
    value = value.replace(/\([^()]*\)|\[[^[\]]*\]|\{[^{}]*\}/g, '');
  }
  // What still opens a bracket goes on to later lines.
  return /\.optional\b/.test(value.replace(/[([{].*/, ''));
}

/**
 * A file of pure additions is additive when each block of added lines is either a whole new declaration (it starts with
 * an export, its brackets balance, and in a file that already existed it is not a kind TypeScript merges by name) or
 * single optional field lines that close nothing. Added lines that close a bracket, or open one a later line closes,
 * can move existing lines into another declaration, so any other block is unknown.
 */
function additionsVerdict(status: string, added: readonly DiffLine[]): WatchpointChange {
  const runs: DiffLine[][] = [];
  let run: DiffLine[] = [];
  for (const l of added) {
    run.push(l);
    if (l.runEnd) {
      runs.push(run);
      run = [];
    }
  }
  let earned = false;
  for (const block of runs) {
    const body = block.filter((l) => !BLANK.test(l.text));
    if (body.length === 0) continue;
    const texts = body.map((l) => l.text);
    const first = body[0]?.text ?? '';
    if (status === 'A' || exportedNames(first).length > 0) {
      if (!balanced(texts)) return WatchpointChange.Unknown;
      if (status !== 'A' && texts.some((t) => MERGEABLE.test(t))) return WatchpointChange.Unknown;
      if (!texts.some((t) => exportedNames(t).length > 0)) return WatchpointChange.Unknown;
    } else {
      const fields = body.every(
        (l) => isOptionalField(l.text) && !CLOSING.test(l.text) && balanced([l.text]),
      );
      if (!fields) return WatchpointChange.Unknown;
    }
    earned = true;
  }
  return earned ? WatchpointChange.Additive : WatchpointChange.Unknown;
}

function removedVerdict(
  added: readonly DiffLine[],
  removed: readonly DiffLine[],
): WatchpointChange {
  const addedExports = new Set(added.flatMap((l) => exportedNames(l.text)));
  const addedFields = new Map<string, DiffLine>();
  for (const l of added) {
    const field = FIELD.exec(l.text)?.[1];
    if (field !== undefined) addedFields.set(field, l);
  }
  const addedLiterals = new Set(added.map((l) => LITERAL.exec(l.text)?.[1]));
  for (const l of removed) {
    const names = exportedNames(l.text);
    const field = FIELD.exec(l.text);
    const literal = LITERAL.exec(l.text)?.[1];
    if (names.length > 0) {
      if (names.some((n) => !addedExports.has(n))) return WatchpointChange.Risky;
    } else if (field?.[1] !== undefined) {
      const now = addedFields.get(field[1]);
      if (now === undefined) return WatchpointChange.Risky;
      if (isOptionalField(l.text) && !isOptionalField(now.text)) return WatchpointChange.Risky;
    } else if (literal !== undefined && !addedLiterals.has(literal)) {
      return WatchpointChange.Risky;
    }
  }
  return WatchpointChange.Unknown;
}
