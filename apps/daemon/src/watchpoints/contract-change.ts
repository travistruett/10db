import { WatchpointChange } from '@10db/contracts';
import { diffLines, type DiffLine } from './diff-lines';

const EXPORT =
  /^\s*export\s+(?:declare\s+)?(?:const|let|function|class|type|interface|enum)\s+(\w+)/;
const EXPORT_LIST = /^\s*export\s*(?:type\s*)?\{([^}]*)\}/;
const FIELD = /^\s*(?:readonly\s+)?['"]?(\w+)['"]?(\?)?\s*:/;
const LITERAL = /^\s*['"]([^'"]+)['"],?\s*$/;
const NOISE = /^\s*(?:$|\/\/|\/\*|\*|import\b|[{}()[\]<>,;]+\s*$|\}\)?;?\s*$)/;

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
  let inNewExport = file.status === 'A';
  let sawExport = false;
  for (const l of added) {
    if (!NOISE.test(l.text)) {
      if (exportedNames(l.text).length > 0) {
        inNewExport = true;
        sawExport = true;
      } else if (!inNewExport) {
        const field = FIELD.exec(l.text);
        const optional = field !== null && (field[2] === '?' || l.text.includes('.optional('));
        if (!optional) return WatchpointChange.Unknown;
        sawExport = true;
      }
    }
    if (l.runEnd) inNewExport = file.status === 'A';
  }
  return sawExport ? WatchpointChange.Additive : WatchpointChange.Unknown;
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
      const wasOptional = field[2] === '?' || l.text.includes('.optional(');
      const isOptional = FIELD.exec(now.text)?.[2] === '?' || now.text.includes('.optional(');
      if (wasOptional && !isOptional) return WatchpointChange.Risky;
    } else if (literal !== undefined && !addedLiterals.has(literal)) {
      return WatchpointChange.Risky;
    }
  }
  return WatchpointChange.Unknown;
}
