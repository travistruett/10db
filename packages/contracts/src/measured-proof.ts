import { DeferredProof, deferredProof } from './deferred-proof';

/**
 * Criteria that ask for a measured quantity: numbers, before and after, timings, counts, sizes. One is met only
 * when the lane records what it measured, how and where, in the fixed shape read here; a criterion restated with
 * no number is not met. A closed pattern table, like `deferred-proof.ts`: a criterion that matches none is judged
 * as any other.
 */

const QUANTITY = String.raw`(?:measurements|numbers|timings|latency|counts|sizes|durations|rates)`;
/** Singular quantities, read only beside a before/after, where "the rate limit" or "a count" alone are not. */
const ONE_QUANTITY = String.raw`(?:${QUANTITY}|measurement|number|timing|count|size|duration|rate)`;
const BEFORE_AFTER = String.raw`before\s*(?:\/|and|&|vs\.?|versus)\s*after`;
const PER_UNIT = String.raw`per\s+(?:second|minute|hour|day|run|build|session|task)`;
const WRITTEN_IN = String.raw`(?:pull\s+request|pr|handoff)(?:'s)?(?:\s+(?:body|description|notes?))?`;
const WRITES = String.raw`(?:shows?|states?|records?|reports?|gives?|lists?|includes?|has|quotes?|carries)`;
const TIME = String.raw`~?\d+(?:\.\d+)?\s*(?:ms|milliseconds?|s|secs?|seconds?|m|mins?|minutes?)`;

const MEASUREMENT: readonly RegExp[] = [
  // "The PR shows the spawns per minute", "the pull request records the bundle sizes".
  new RegExp(
    String.raw`\b${WRITTEN_IN}\s+${WRITES}\b[^.;]{0,80}?\b(?:${QUANTITY}|measured\s+values?|${PER_UNIT}|how\s+(?:long|many|much|big|large))\b`,
    'i',
  ),
  new RegExp(String.raw`\b${PER_UNIT}\b[^.;]{0,40}\b${BEFORE_AFTER}\b`, 'i'),
  new RegExp(String.raw`\b${BEFORE_AFTER}\b[^.;]{0,40}\b${PER_UNIT}\b`, 'i'),
  new RegExp(
    String.raw`\b${BEFORE_AFTER}\s+(?:(?:live|real|production|measured)\s+)?${ONE_QUANTITY}\b`,
    'i',
  ),
  // "The spawn count before and after", "the number of spawns before and after".
  new RegExp(
    String.raw`\b${ONE_QUANTITY}(?:\s+of(?:\s+[\w-]+){1,3})?\s+(?:(?:taken|made|from)\s+)?${BEFORE_AFTER}\b`,
    'i',
  ),
  // "The after is at most a quarter of the before", "after is under 50% of the baseline".
  /\bafter\b[^.;]{0,60}(?:\b(?:half|quarter|third|tenth)\b|\d+(?:\.\d+)?\s*(?:%|percent\b|x\b|×|times\b))[^.;]{0,20}?\b(?:before|baseline)\b/i,
  new RegExp(
    String.raw`\b(?:finish(?:es)?|complet(?:es?)|takes?|loads?|responds?|runs?)\s+(?:in\s+)?(?:under|less\s+than|at\s+most)\s+${TIME}\b`,
    'i',
  ),
];

/** Whether `criterion` is met only by measured values. One the pull request's own checks settle is read there. */
export function asksForMeasurement(criterion: string): boolean {
  if (deferredProof(criterion) === DeferredProof.PullRequestChecks) return false;
  return MEASUREMENT.some((p) => p.test(criterion));
}

export const MeasurementKind = {
  Measured: 'measured',
  NotMeasured: 'not_measured',
  /** A record that names the criterion and lacks a number, the method or the place. */
  Incomplete: 'incomplete',
} as const;
export type MeasurementKind = (typeof MeasurementKind)[keyof typeof MeasurementKind];

export type MeasurementRecord =
  | {
      readonly kind: typeof MeasurementKind.Measured;
      readonly values: string;
      readonly method: string;
      readonly where: string;
    }
  | { readonly kind: typeof MeasurementKind.NotMeasured; readonly reason: string }
  | { readonly kind: typeof MeasurementKind.Incomplete; readonly missing: readonly string[] };

/** The field names of a record, as a step is told to write them and as they are read back. */
export const MeasurementField = {
  Criterion: 'Measurement',
  Values: 'Values',
  Method: 'Method',
  Where: 'Where',
  NotMeasured: 'Not measured',
} as const;
export type MeasurementField = (typeof MeasurementField)[keyof typeof MeasurementField];

const FIELDS: readonly MeasurementField[] = Object.values(MeasurementField);
const FIELD_LINE = new RegExp(String.raw`^(${FIELDS.join('|')})\s*:\s*(.*)$`, 'i');

/** A line without the markdown a session may dress it in: a list mark, a heading, a quote, bold. */
const undressed = (line: string): string =>
  line
    .trim()
    .replace(/^(?:[-*+>]|#{1,6}|\d+\.)\s+/, '')
    .replace(/\*\*|__/g, '')
    .trim();

/** A criterion as a record names it, apart from quoting, emphasis, spacing and a closing full stop. */
const named = (criterion: string): string =>
  criterion
    .replace(/["'`*“”‘’]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.+$/, '')
    .toLowerCase();

type Block = Partial<Record<MeasurementField, string>>;

/** Each record in `text`: a criterion line and the fields under it. A field runs on to the next one or a blank line. */
function blocks(text: string): Block[] {
  const found: Block[] = [];
  let block: Block | null = null;
  let field: MeasurementField | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = undressed(raw);
    const match = FIELD_LINE.exec(line);
    const name = FIELDS.find((f) => f.toLowerCase() === match?.[1]?.toLowerCase());
    if (match && name !== undefined) {
      if (name === MeasurementField.Criterion) {
        block = {};
        found.push(block);
      }
      field = block === null ? null : name;
      if (block !== null) block[name] = (match[2] ?? '').trim();
    } else if (line === '') {
      field = null;
    } else if (block !== null && field !== null) {
      block[field] = `${block[field] ?? ''}\n${line}`.trim();
    }
  }
  return found;
}

function recordOf(block: Block): MeasurementRecord {
  const reason = block[MeasurementField.NotMeasured] ?? '';
  if (reason !== '') return { kind: MeasurementKind.NotMeasured, reason };
  const values = block[MeasurementField.Values] ?? '';
  const method = block[MeasurementField.Method] ?? '';
  const where = block[MeasurementField.Where] ?? '';
  const missing = [
    ...(/\d/.test(values) ? [] : ['a number in Values']),
    ...(method === '' ? ['the Method'] : []),
    ...(where === '' ? ['Where it ran'] : []),
  ];
  return missing.length > 0
    ? { kind: MeasurementKind.Incomplete, missing }
    : { kind: MeasurementKind.Measured, values, method, where };
}

/** What `text` (a step's report or notes) records for `criterion`: its last record of it, or null when none. */
export function measurementOf(text: string, criterion: string): MeasurementRecord | null {
  const wanted = named(criterion);
  const block = blocks(text).findLast((b) => named(b[MeasurementField.Criterion] ?? '') === wanted);
  return block === undefined ? null : recordOf(block);
}
