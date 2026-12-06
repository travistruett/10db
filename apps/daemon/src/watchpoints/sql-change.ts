import { WatchpointChange } from '@10db/contracts';
import { diffLines } from './diff-lines';

/**
 * The statements of some SQL, upper-cased, with comments gone, identifiers unquoted and every string literal emptied,
 * split on the semicolons outside strings and comments. Null when the text can't be read unambiguously (an unterminated
 * string or comment, a dollar quote, a bracketed identifier, a `#` comment, a nested comment, a backslash inside a string): the caller then fails closed.
 */
function statementsOf(lines: readonly string[]): string[] | null {
  const text = lines.join('\n');
  const out: string[] = [];
  let current = '';
  for (let i = 0; i < text.length;) {
    const ch = text.charAt(i);
    const two = text.slice(i, i + 2);
    if (two === '--') {
      const end = text.indexOf('\n', i);
      i = end < 0 ? text.length : end;
    } else if (text.startsWith('/*!', i) || text.startsWith('/*+', i)) {
      // A MySQL executable comment or a hint is code, not a comment.
      return null;
    } else if (two === '/*') {
      const end = text.indexOf('*/', i + 2);
      // A comment that opens another is nested in some dialects, where its end is not the first `*/`.
      if (end < 0 || text.slice(i + 2, end).includes('/*')) return null;
      current += ' ';
      i = end + 2;
    } else if (ch === '$' || ch === '[' || ch === '#') {
      // Dollar quotes, bracketed identifiers and `#` comments are dialect forms this scan doesn't model.
      return null;
    } else if (ch === "'" || ch === '"' || ch === '`') {
      let j = i + 1;
      let body = '';
      for (;;) {
        if (j >= text.length) return null;
        if (text.charAt(j) === '\\') return null;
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

function classifyStatement(statement: string): WatchpointChange {
  if (RISKY.some((rule) => rule.test(statement))) return WatchpointChange.Risky;
  const addColumn = /^ALTER TABLE \S+ ADD (?:COLUMN )?(?!CONSTRAINT|PRIMARY|FOREIGN|UNIQUE|CHECK)/;
  if (addColumn.test(statement)) {
    // A column that existing rows can't fill fails or rewrites the table.
    return /\bNOT NULL\b/.test(statement) && !/\bDEFAULT\b/.test(statement)
      ? WatchpointChange.Risky
      : WatchpointChange.Additive;
  }
  if (/^CREATE (?:UNIQUE )?(?:VIRTUAL )?(?:TABLE|INDEX)\b/.test(statement)) {
    return WatchpointChange.Additive;
  }
  return WatchpointChange.Unknown;
}

/** What a migration file's patch does to existing data: risky, additive, or unknown when a statement is not recognised. */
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
  const addedStatements = statementsOf(lines.filter((l) => l.sign === '+').map((l) => l.text));
  if (addedStatements === null) return WatchpointChange.Unknown;
  const verdicts = addedStatements.map(classifyStatement);
  if (verdicts.length === 0) return WatchpointChange.Unknown;
  if (verdicts.includes(WatchpointChange.Risky)) return WatchpointChange.Risky;
  return verdicts.includes(WatchpointChange.Unknown)
    ? WatchpointChange.Unknown
    : WatchpointChange.Additive;
}
