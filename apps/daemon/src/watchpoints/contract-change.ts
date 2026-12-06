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

const WIDENS = /\.(?:optional|nullable|nullish|default)\(/;

/**
 * What a change to a TypeScript contract file (zod schemas, interfaces, `as const` objects) does to those who depend on
 * it. Risky: an export, field, enum member or literal that was removed or renamed, or a field that stopped being
 * optional. Additive: a new export or a new optional field. Anything else it can't place is unknown.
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
  const addedExports = new Set(added.flatMap((l) => exportedNames(l.text)));
  const addedFields = new Map<string, DiffLine>();
  for (const l of added) {
    const field = FIELD.exec(l.text)?.[1];
    if (field !== undefined) addedFields.set(field, l);
  }
  const addedLiterals = new Set(added.map((l) => LITERAL.exec(l.text)?.[1]).filter(Boolean));
  const verdicts: WatchpointChange[] = [];
  const consumed = new Set<DiffLine>();
  for (const l of removed) {
    const names = exportedNames(l.text);
    const field = FIELD.exec(l.text);
    const literal = LITERAL.exec(l.text)?.[1];
    if (names.length > 0) {
      if (names.some((n) => !addedExports.has(n))) verdicts.push(WatchpointChange.Risky);
      else consumed.add(l);
    } else if (field?.[1] !== undefined) {
      const now = addedFields.get(field[1]);
      if (now === undefined) verdicts.push(WatchpointChange.Risky);
      else {
        consumed.add(now);
        consumed.add(l);
        const wasOptional = field[2] === '?' || l.text.includes('.optional(');
        const isOptional = FIELD.exec(now.text)?.[2] === '?' || now.text.includes('.optional(');
        if (wasOptional && !isOptional) verdicts.push(WatchpointChange.Risky);
        else if (!wasOptional && isOptional) verdicts.push(WatchpointChange.Additive);
        else if (l.text.trim() !== now.text.trim()) verdicts.push(WatchpointChange.Unknown);
      }
    } else if (literal !== undefined) {
      if (addedLiterals.has(literal)) consumed.add(l);
      else verdicts.push(WatchpointChange.Risky);
    } else if (!NOISE.test(l.text)) verdicts.push(WatchpointChange.Unknown);
  }
  // A block of added lines that opens with a new export is that export's body.
  let inNewExport = file.status === 'A';
  for (const l of added) {
    if (consumed.has(l) || NOISE.test(l.text)) {
      if (l.runEnd) inNewExport = file.status === 'A';
      continue;
    }
    const names = exportedNames(l.text);
    if (names.length > 0) {
      if (!removed.some((r) => exportedNames(r.text).some((n) => names.includes(n)))) {
        verdicts.push(WatchpointChange.Additive);
        inNewExport = true;
      }
    } else if (inNewExport) {
      verdicts.push(WatchpointChange.Additive);
    } else {
      const field = FIELD.exec(l.text);
      if (field !== null && (field[2] === '?' || WIDENS.test(l.text))) {
        verdicts.push(WatchpointChange.Additive);
      } else verdicts.push(WatchpointChange.Unknown);
    }
    if (l.runEnd) inNewExport = file.status === 'A';
  }
  if (verdicts.length === 0) return WatchpointChange.Unknown;
  if (verdicts.includes(WatchpointChange.Risky)) return WatchpointChange.Risky;
  return verdicts.includes(WatchpointChange.Unknown)
    ? WatchpointChange.Unknown
    : WatchpointChange.Additive;
}
