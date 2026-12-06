import { AcceptanceVerdict, type AcceptanceCriterionResult } from './acceptance';
import { DeferredProof, deferredProof } from './deferred-proof';
import type { LandingDetail } from './landing-record';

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
  return ownedMeasureOf(criterion) !== null || MEASUREMENT.some((p) => p.test(criterion));
}

const TIME_PARTS = String.raw`~?(\d+(?:\.\d+)?)\s*(ms|milliseconds?|secs?|seconds?|s|mins?|minutes?|m)\b`;
const BOUND = String.raw`(?:finish(?:es)?|complet(?:es?)|runs?|takes?)\s+(?:in\s+)?(?:under|less\s+than|at\s+most|within)\s+${TIME_PARTS}`;
const GAP = String.raw`[^.;]{0,40}?`;
/** "The full gate", "the pipeline", "CI": the landing's whole check. */
const WHOLE_CHECK = String.raw`\b(?:full\s+(?:gate|check|suite)|the\s+gate|ci|the\s+pipeline)\b`;
const WHOLE_BOUND = new RegExp(String.raw`${WHOLE_CHECK}${GAP}\b${BOUND}`, 'i');
/** "The e2e step", "the lint job", "unit phase". */
const PHASE_BOUND = new RegExp(String.raw`\b([\w-]+)\s+(?:phase|step|job)\b${GAP}\b${BOUND}`, 'i');
/** "e2e in the gate". */
const IN_GATE_BOUND = new RegExp(String.raw`\b([\w-]+)\s+in\s+the\s+gate\b${GAP}\b${BOUND}`, 'i');
/** Words before "step" or "job" that name no phase of the gate. */
const NOT_A_PHASE = new Set([
  'a',
  'an',
  'the',
  'this',
  'that',
  'each',
  'every',
  'any',
  'one',
  'last',
  'first',
  'next',
  'fast',
  'changed',
  'check',
  'gate',
  'full',
  'ci',
  'pre',
  'precheck',
  'whole',
]);

function seconds(value: string | undefined, unit: string | undefined): number | null {
  if (value === undefined || unit === undefined) return null;
  const n = Number(value);
  const u = unit.toLowerCase();
  if (u === 'ms' || u.startsWith('milli')) return n / 1000;
  if (u.startsWith('m')) return n * 60;
  return n;
}

/**
 * A duration bound 10db times itself at landing: on the landing's full check (the project's gate, or a pull
 * request's required checks), or on one named phase of it. A closed table anchored to the check's own words: a bare
 * "check", "the fast check", a precheck and every other quantity are never owned and stay the lane's to measure.
 * Null for anything it cannot read; it never guesses.
 */
export function ownedMeasureOf(
  criterion: string,
): { readonly phase: string | null; readonly limitSeconds: number } | null {
  for (const re of [PHASE_BOUND, IN_GATE_BOUND]) {
    const m = re.exec(criterion);
    const name = m?.[1]?.toLowerCase();
    if (name === undefined || NOT_A_PHASE.has(name)) continue;
    const limit = seconds(m?.[2], m?.[3]);
    if (limit !== null) return { phase: name, limitSeconds: limit };
  }
  const whole = WHOLE_BOUND.exec(criterion);
  const limit = seconds(whole?.[1], whole?.[2]);
  return limit === null ? null : { phase: null, limitSeconds: limit };
}

const clock = (secondsTaken: number): string => {
  const whole = Math.round(secondsTaken);
  return whole >= 60
    ? `${String(Math.floor(whole / 60))}m ${String(whole % 60)}s`
    : `${String(whole)}s`;
};

/**
 * The reading of an owned measure from what landed: met within the limit, not met over it, and unread, with a
 * note that reads as a setup-health line, when the landing has no timing for it (no check record, no phase
 * summary, no such phase, or the phase was skipped).
 */
export function ownedMeasureMet(
  criterion: string,
  landing: LandingDetail,
): AcceptanceCriterionResult {
  const unread = (note: string): AcceptanceCriterionResult => ({
    criterion,
    verdict: AcceptanceVerdict.Unread,
    note,
  });
  const owned = ownedMeasureOf(criterion);
  if (owned === null) return unread('10db does not time this criterion');
  const what = owned.phase === null ? 'the full check' : `\`${owned.phase}\``;
  const cannot = (why: string): AcceptanceCriterionResult =>
    unread(`10db can't time ${what}: ${why}`);
  const check = landing.check;
  if (check === null)
    return cannot(
      landing.pr === null
        ? 'the landing has no check record'
        : "a pull request's checks are not timed yet",
    );
  let taken: number;
  if (owned.phase === null) taken = check.durationMs / 1000;
  else {
    if (check.phases === null) return cannot('the gate prints no `GATE PASS|FAIL` line');
    const phase = check.phases.find((p) => p.name.toLowerCase() === owned.phase);
    if (phase === undefined) return cannot('the gate has no phase of that name');
    if (phase.status === 'skipped') return cannot('the phase was skipped');
    taken = phase.seconds;
  }
  const numbers = `${what} took ${clock(taken)}, limit ${clock(owned.limitSeconds)}, on ${landing.landedSha.slice(0, 9)}`;
  return taken <= owned.limitSeconds
    ? { criterion, verdict: AcceptanceVerdict.Met, note: numbers }
    : { criterion, verdict: AcceptanceVerdict.NotMet, note: numbers };
}

/**
 * Whether a run's landing earns credit: something landed, the landing is verified, and the run reads verified
 * (every criterion proved, a measurement criterion by 10db's own numbers). The one rule the night report asks.
 */
export function landingCredited(input: {
  readonly landing: LandingDetail | null;
  readonly runVerified: boolean;
}): boolean {
  return input.landing !== null && input.landing.verified && input.runVerified;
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
