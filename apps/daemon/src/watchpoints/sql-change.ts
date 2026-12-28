import { WatchpointChange } from '@10db/contracts';
import { diffLines } from './diff-lines';

/** The line drizzle writes between a migration's statements. */
const BREAKPOINT = '--> statement-breakpoint';

/**
 * The statements of some SQL, upper-cased, with `--` comments gone, identifiers unquoted and every string literal
 * emptied, split on the semicolons outside strings. The text is first split on drizzle's breakpoint, as drizzle does,
 * and each chunk read alone. Null when the text can't be read unambiguously, so the caller fails closed: the
 * breakpoint anywhere but alone on its line, any `/*` (dialects disagree on what a block comment is), a `--` not
 * followed by whitespace (MySQL reads it as code), a dollar quote, a bracketed identifier, a `#`, an unterminated
 * string, or a backslash inside one.
 */
function statementsOf(lines: readonly string[]): string[] | null {
  const text = lines.join('\n');
  if (text.includes('/*')) return null;
  if (text.split('\n').some((l) => l.includes(BREAKPOINT) && l.trim() !== BREAKPOINT)) return null;
  const out: string[] = [];
  for (const chunk of text.split(BREAKPOINT)) {
    const found = chunkStatements(chunk);
    if (found === null) return null;
    out.push(...found);
  }
  return out;
}

function chunkStatements(text: string): string[] | null {
  const out: string[] = [];
  let current = '';
  for (let i = 0; i < text.length;) {
    const ch = text.charAt(i);
    if (text.startsWith('--', i)) {
      if (i + 2 < text.length && !/[ \t\r\n]/.test(text.charAt(i + 2))) return null;
      const end = text.indexOf('\n', i);
      i = end < 0 ? text.length : end;
    } else if (ch === '$' || ch === '[' || ch === '#') {
      return null;
    } else if (ch === "'" || ch === '"' || ch === '`') {
      let j = i + 1;
      let body = '';
      for (;;) {
        if (j >= text.length || text.charAt(j) === '\\') return null;
        if (text.charAt(j) === ch) {
          if (text.charAt(j + 1) !== ch) break;
          body += ch;
          j += 2;
        } else body += text.charAt(j++);
      }
      // A quoted name is one token: its spaces and parentheses must not read as structure.
      current += ch === "'" ? "''" : body.replace(/[\s()]/g, '_');
      i = j + 1;
    } else if (ch === ';') {
      out.push(current);
      current = '';
      i += 1;
    } else {
      current += ch;
      i += 1;
    }
  }
  out.push(current);
  return out.map((s) => s.replace(/\s+/g, ' ').trim().toUpperCase()).filter((s) => s !== '');
}

const RISKY = [
  // Data or structure that is gone afterwards, a rename, or a table rebuilt around a copy of its rows.
  /\bDROP\b/,
  /\bTRUNCATE\b/,
  /\bDELETE FROM\b/,
  /^UPDATE\b/,
  /\bRENAME\b/,
  /\bALTER COLUMN\b/,
  /\bMODIFY\b/,
  /__NEW_/,
];

const NAME = String.raw`[\w.]+`;

/** The text before the first `(` and after the `)` that closes it, or null when the parentheses don't balance. */
function aroundFirstParens(statement: string): { head: string; tail: string } | null {
  const open = statement.indexOf('(');
  if (open < 0) return null;
  let depth = 0;
  for (let i = open; i < statement.length; i++) {
    const ch = statement.charAt(i);
    if (ch === '(') depth += 1;
    else if (ch === ')' && --depth === 0) {
      return { head: statement.slice(0, open).trim(), tail: statement.slice(i + 1).trim() };
    }
  }
  return null;
}

const TABLE_OPTIONS = /^(?:(?:STRICT|WITHOUT ROWID)(?: ?, ?(?:STRICT|WITHOUT ROWID))*)?$/;
const CREATE_TABLE = new RegExp(String.raw`^CREATE TABLE (?:IF NOT EXISTS )?${NAME}$`);
const CREATE_INDEX = new RegExp(
  String.raw`^CREATE (?:UNIQUE )?INDEX (?:IF NOT EXISTS )?${NAME} ON ${NAME}$`,
);
const ADD_COLUMN = new RegExp(
  String.raw`^ALTER TABLE ${NAME} ADD (?:COLUMN )?(?!(?:CONSTRAINT|PRIMARY|FOREIGN|UNIQUE|CHECK|INDEX|KEY)\b)${NAME} [^,]*$`,
);

/**
 * The only statements that count as additive; each must match whole. A table or index is the one balanced column list
 * with nothing after it but a table's STRICT / WITHOUT ROWID, so `AS SELECT`, `INHERITS` and `PARTITION` are not it.
 */
function isAdditiveShape(statement: string): boolean {
  if (ADD_COLUMN.test(statement)) return true;
  const around = aroundFirstParens(statement);
  if (around === null) return false;
  if (CREATE_TABLE.test(around.head)) return TABLE_OPTIONS.test(around.tail);
  return CREATE_INDEX.test(around.head) && around.tail === '';
}

function classifyStatement(statement: string): WatchpointChange {
  if (RISKY.some((rule) => rule.test(statement))) return WatchpointChange.Risky;
  if (!isAdditiveShape(statement)) return WatchpointChange.Unknown;
  const column = new RegExp(String.raw`^ALTER TABLE ${NAME} ADD (?:COLUMN )?${NAME} (.*)$`).exec(
    statement,
  );
  if (column === null) return WatchpointChange.Additive;
  // NOT NULL is safe only when the existing rows get a value: a default after the type that is not NULL.
  const defaulted = /(?:^| )DEFAULT (?!NULL\b)\S/.test(column[1] ?? '');
  return /\bNOT NULL\b/.test(column[1] ?? '') && !defaulted
    ? WatchpointChange.Risky
    : WatchpointChange.Additive;
}

/**
 * What a migration file's patch does to existing data. Additive is an allowlist (new tables and indexes, a nullable or
 * defaulted column); a statement it doesn't match is unknown, and the risky patterns only say which of the two.
 */
export function classifySql(file: {
  readonly status: string;
  readonly patch: string;
  readonly clipped: boolean;
}): WatchpointChange {
  if (file.status === 'D') return WatchpointChange.Risky;
  if (file.clipped) return WatchpointChange.Unknown;
  const lines = diffLines(file.patch);
  // Editing a migration that may have run is rewriting history.
  const removed = statementsOf(lines.filter((l) => l.sign === '-').map((l) => l.text));
  if (removed === null || removed.length > 0) return WatchpointChange.Risky;
  const added = statementsOf(lines.filter((l) => l.sign === '+').map((l) => l.text));
  if (added === null || added.length === 0) return WatchpointChange.Unknown;
  const verdicts = added.map(classifyStatement);
  if (verdicts.includes(WatchpointChange.Risky)) return WatchpointChange.Risky;
  // An edit to a migration that already exists never runs where it already ran, so appended statements aren't safe.
  return verdicts.includes(WatchpointChange.Unknown) || file.status !== 'A'
    ? WatchpointChange.Unknown
    : WatchpointChange.Additive;
}
