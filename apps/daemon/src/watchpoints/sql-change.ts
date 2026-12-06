import { WatchpointChange } from '@10db/contracts';
import { diffLines } from './diff-lines';

/** A statement, upper-cased, with comments and quoting taken out and whitespace folded. */
function statementsOf(lines: readonly string[]): string[] {
  return lines
    .join('\n')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ')
    .replace(/[`"[\]]/g, '')
    .split(';')
    .map((s) => s.replace(/\s+/g, ' ').trim().toUpperCase())
    .filter((s) => s !== '');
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
  if (statementsOf(lines.filter((l) => l.sign === '-').map((l) => l.text)).length > 0) {
    return WatchpointChange.Risky;
  }
  const verdicts = statementsOf(lines.filter((l) => l.sign === '+').map((l) => l.text)).map(
    classifyStatement,
  );
  if (verdicts.length === 0) return WatchpointChange.Unknown;
  if (verdicts.includes(WatchpointChange.Risky)) return WatchpointChange.Risky;
  return verdicts.includes(WatchpointChange.Unknown)
    ? WatchpointChange.Unknown
    : WatchpointChange.Additive;
}
