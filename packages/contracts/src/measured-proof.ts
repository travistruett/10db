import { AcceptanceVerdict, type AcceptanceCriterionResult } from './acceptance';
import { DeferredProof, deferredProof } from './deferred-proof';
import { PhaseStatus } from './gate-check';
import { LandingRoute, type LandingDetail } from './landing-record';
import { withoutTrailing } from './trailing-character';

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

/**
 * What 10db can time at a landing in a project, from its last check record: the local gate's, or a pull request's
 * required checks. `phases` are that record's lower-cased phase names (a required check's name is one), and `whole`
 * says it timed the check as a whole. A project with no such record has no scope: 10db times nothing there, and
 * every measurement stays the lane's.
 */
export interface OwnedScope {
  readonly phases: readonly string[];
  readonly whole: boolean;
}

/** What 10db tells a session about a criterion it times itself at landing, and what an unread result of one says. */
export const OWNED_MEASURE_NOTE = '10db measures this at landing';

/** How the note of an owned measure 10db could not time at landing begins, followed by what it lacked. */
export const CANNOT_TIME_PREFIX = "10db can't time ";

const TIME_PARTS = String.raw`~?(\d+(?:\.\d+)?)\s*(ms|milliseconds?|secs?|seconds?|s|mins?|minutes?|m|hours?|hrs?|h)\b`;
const VERB = String.raw`(?:finish(?:es)?|complet(?:es?)|runs?|takes?)\s+`;
/** What follows the subject: "finishes in under 15 minutes", "takes no more than 1h", "runs in 20 minutes or less". */
const BOUND = new RegExp(
  String.raw`^(?:\s+(?:now|always|still|must|should|will|can))*\s+${VERB}(?:(?:in\s+)?(?:under|less\s+than|at\s+most|within|no\s+more\s+than)\s+${TIME_PARTS}|(?:in\s+)?${TIME_PARTS}\s+or\s+(?:less|under|fewer))`,
  'i',
);
/** The gate itself as the subject of the bound: never a step, job or build of something else. */
const WHOLE_SUBJECT = new RegExp(
  String.raw`\b(?:(?:the\s+)?full\s+(?:gate|check|suite)|the\s+gate|make\s+gate|the\s+CI\s+(?:run|pipeline)|the\s+pipeline|CI)\b`,
  'gi',
);
/** "The e2e step", "the lint job", "the unit phase", with "of the gate" allowed: a name, to be found in the check. */
const PHASE_SUBJECT = new RegExp(
  String.raw`\b([\w-]+)\s+(?:phase|step|job)(?:\s+(?:of|in)\s+the\s+(?:full\s+)?gate)?|\b([\w-]+)\s+in\s+the\s+(?:full\s+)?gate`,
  'gi',
);

function seconds(value: string | undefined, unit: string | undefined): number | null {
  if (value === undefined || unit === undefined) return null;
  const n = Number(value);
  const u = unit.toLowerCase();
  if (u === 'ms' || u.startsWith('milli')) return n / 1000;
  if (u.startsWith('h')) return n * 3600;
  if (u.startsWith('m')) return n * 60;
  return n;
}

function boundAfter(criterion: string, end: number): number | null {
  const m = BOUND.exec(criterion.slice(end));
  return seconds(m?.[1] ?? m?.[3], m?.[2] ?? m?.[4]);
}

/**
 * The duration bound a criterion puts on the gate or on a named phase, read from its words alone: the subject must
 * be the gate itself ("the gate", "make gate", "the full check", "the CI run") or a name followed by phase, step or
 * job, and the bound must follow it directly. Nothing about the project is known here, so a phase is only a name;
 * `ownedMeasureOf` decides whether 10db can time it. Null for anything it cannot read; it never guesses.
 */
export function gateBoundOf(
  criterion: string,
): { readonly phase: string | null; readonly limitSeconds: number } | null {
  for (const m of criterion.matchAll(PHASE_SUBJECT)) {
    const limit = boundAfter(criterion, m.index + m[0].length);
    const name = (m[1] ?? m[2])?.toLowerCase();
    if (limit !== null && name !== undefined) return { phase: name, limitSeconds: limit };
  }
  for (const m of criterion.matchAll(WHOLE_SUBJECT)) {
    const limit = boundAfter(criterion, m.index + m[0].length);
    if (limit !== null) return { phase: null, limitSeconds: limit };
  }
  return null;
}

/**
 * A duration bound 10db times itself at landing: on the project's full check, or on a phase that appears in the
 * project's last check record. Null without a scope (no check recorded yet), for a full check or a phase that
 * record did not time, and for anything `gateBoundOf` cannot read: those stay the lane's to measure.
 */
export function ownedMeasureOf(
  criterion: string,
  scope: OwnedScope | null,
): { readonly phase: string | null; readonly limitSeconds: number } | null {
  if (scope === null) return null;
  const bound = gateBoundOf(criterion);
  if (bound === null) return null;
  const timed = bound.phase === null ? scope.whole : scope.phases.includes(bound.phase);
  return timed ? bound : null;
}

/** What a landing's check can lack for a measure, in the local gate's words. */
const GATE_LACKS = {
  check: 'the landing has no check record',
  duration: 'the check record has no duration',
  phases: 'the gate prints no `GATE PASS|FAIL` line',
  phase: 'the gate has no phase of that name',
  skipped: 'the phase was skipped',
} as const;

const NO_SUCH_REQUIRED_CHECK = 'no required check of that name was timed';

/** The same, of a pull request's required checks. */
const REQUIRED_CHECKS_LACK: Record<keyof typeof GATE_LACKS, string> = {
  check: 'the required checks did not pass on the merged head, or could not be read',
  duration: 'a required check reports no start and finish time',
  phases: NO_SUCH_REQUIRED_CHECK,
  phase: NO_SUCH_REQUIRED_CHECK,
  skipped: 'the check was skipped',
};

const clock = (secondsTaken: number): string => {
  const whole = Math.round(secondsTaken);
  return whole >= 60
    ? `${String(Math.floor(whole / 60))}m ${String(whole % 60)}s`
    : `${String(whole)}s`;
};

/**
 * The reading of an owned measure from what landed: met within the limit, not met over it, and unread, with a
 * note that reads as a setup-health line, when the landing has no timing for it (no check record, no duration,
 * no phase summary, no such phase, or the phase was skipped).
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
  const owned = gateBoundOf(criterion);
  if (owned === null) return unread('10db does not time this criterion');
  const what = owned.phase === null ? 'the full check' : `\`${owned.phase}\``;
  const cannot = (why: string): AcceptanceCriterionResult =>
    unread(`${CANNOT_TIME_PREFIX}${what}: ${why}`);
  const check = landing.check;
  const lacks = landing.route === LandingRoute.PullRequest ? REQUIRED_CHECKS_LACK : GATE_LACKS;
  if (check === null) return cannot(lacks.check);
  let taken: number;
  if (owned.phase === null) {
    if (check.durationMs === null) return cannot(lacks.duration);
    taken = check.durationMs / 1000;
  } else {
    if (check.phases === null) return cannot(lacks.phases);
    const phase = check.phases.find((p) => p.name.toLowerCase() === owned.phase);
    if (phase === undefined) return cannot(lacks.phase);
    if (phase.status === PhaseStatus.Skipped) return cannot(lacks.skipped);
    taken = phase.seconds;
  }
  const numbers = `${what} took ${clock(taken)}, limit ${clock(owned.limitSeconds)}, on ${landing.landedSha.slice(0, 9)}`;
  return taken <= owned.limitSeconds
    ? { criterion, verdict: AcceptanceVerdict.Met, note: numbers }
    : { criterion, verdict: AcceptanceVerdict.NotMet, note: numbers };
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
  withoutTrailing(
    criterion
      .replace(/["'`*“”‘’]/g, '')
      .replace(/\s+/g, ' ')
      .trim(),
    '.',
  ).toLowerCase();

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

const CHECKLIST_LINE = /^checklist\s*:\s*(.+?)\s*::\s*(.+)$/i;
const CHECKED_LINE = /^checked\s*:\s*(.+?)\s*::\s*(.+)$/i;

/** What the last line of `text` in the shape of `line` says of `criterion`, or null when none names it. */
function lastLineOf(line: RegExp, text: string, criterion: string): string | null {
  const wanted = named(criterion);
  for (const raw of text.split(/\r?\n/).reverse()) {
    const match = line.exec(undressed(raw));
    const [, said, words] = match ?? [];
    if (said !== undefined && words !== undefined && named(said) === wanted) return words.trim();
  }
  return null;
}

/**
 * What `text` (a step's report) says the builder does to check `criterion`, from a line
 * `Checklist: <criterion> :: <one sentence>`: the last such line for it, or null when none.
 */
export function checklistTextOf(text: string, criterion: string): string | null {
  return lastLineOf(CHECKLIST_LINE, text, criterion);
}

/**
 * What `text` (a step's report or notes) says an agent did and saw when it checked `criterion`, from a line
 * `Checked: <criterion> :: <what it did and saw>`: the last such line for it, or null when none.
 */
export function checkedTextOf(text: string, criterion: string): string | null {
  return lastLineOf(CHECKED_LINE, text, criterion);
}

/** What `text` (a step's report or notes) records for `criterion`: its last record of it, or null when none. */
export function measurementOf(text: string, criterion: string): MeasurementRecord | null {
  const wanted = named(criterion);
  const block = blocks(text).findLast((b) => named(b[MeasurementField.Criterion] ?? '') === wanted);
  return block === undefined ? null : recordOf(block);
}
