import { WatchpointChange } from '@10db/contracts';
import { diffLines } from './diff-lines';

/** The line drizzle writes between a migration's statements. */
const BREAKPOINT = '--> statement-breakpoint';

/**
 * The statements of some SQL, upper-cased, with `--` comments gone, identifiers unquoted and every string literal
 * emptied, split on the semicolons outside strings. Null when the text can't be read unambiguously, so the caller
 * fails closed: any `/*` (dialects disagree on what a block comment is), a `--` not followed by whitespace (MySQL reads
 * it as code), a dollar quote, a bracketed identifier, a `#`, an unterminated string, or a backslash inside one.
 */
function statementsOf(lines: readonly string[]): string[] | null {
  const text = lines.join('\n');
  if (text.includes('/*')) return null;
  const out: string[] = [];
  let current = '';
  for (let i = 0; i < text.length;) {
    const ch = text.charAt(i);
    if (text.startsWith('--', i)) {
      if (text.startsWith(BREAKPOINT, i)) i += BREAKPOINT.length;
      else if (i + 2 < text.length && !/[ \t\r\n]/.test(text.charAt(i + 2))) return null;
      else i += 2;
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
      current += ch === "'" ? "''" : body.replace(/\s+/g, '_');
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
/** The only statements that count as additive; each must match whole. */
const ADDITIVE = [
  new RegExp(
    String.raw`^CREATE TABLE (?:IF NOT EXISTS )?${NAME} \(.*\)(?: STRICT| WITHOUT ROWID|,)*$`,
  ),
  new RegExp(String.raw`^CREATE (?:UNIQUE )?INDEX (?:IF NOT EXISTS )?${NAME} ON ${NAME} ?\(.*\)$`),
  // A column added to a table: nullable, or NOT NULL only with a default for the existing rows.
  new RegExp(
    String.raw`^ALTER TABLE ${NAME} ADD (?:COLUMN )?(?!CONSTRAINT|PRIMARY|FOREIGN|UNIQUE|CHECK|INDEX|KEY)${NAME} [^,]*$`,
  ),
];

function classifyStatement(statement: string): WatchpointChange {
  if (RISKY.some((rule) => rule.test(statement))) return WatchpointChange.Risky;
  if (!ADDITIVE.some((rule) => rule.test(statement))) return WatchpointChange.Unknown;
  const addsColumn = statement.startsWith('ALTER TABLE');
  return addsColumn && /\bNOT NULL\b/.test(statement) && !/\bDEFAULT\b/.test(statement)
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
  return verdicts.includes(WatchpointChange.Unknown)
    ? WatchpointChange.Unknown
    : WatchpointChange.Additive;
}
