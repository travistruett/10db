import { describe, expect, it } from 'vitest';
import { AcceptanceVerdict } from './acceptance';
import type { LandingDetail } from './landing-record';
import {
  checklistTextOf,
  gateBoundOf,
  landingCredited,
  MeasurementKind,
  measurementOf,
  ownedMeasureMet,
  ownedMeasureOf,
  type OwnedScope,
} from './measured-proof';

const landing = (check: LandingDetail['check'], verified = true): LandingDetail => ({
  route: 'lane',
  landedSha: 'abcdef0123456789',
  checkedSha: 'abcdef0123456789',
  matchesCheck: true,
  approvedSha: null,
  workTip: null,
  check,
  checkGreen: true,
  pr: null,
  verified,
  unverifiedWhy: verified ? null : 'check_red',
});
const check = (seconds: number, phases: { name: string; seconds: number }[] | null) => ({
  head: null,
  baseTip: null,
  tree: null,
  durationMs: seconds * 1000,
  queuedMs: null,
  timedOut: false,
  phases: phases?.map((p) => ({ ...p, status: 'passed' as const })) ?? null,
  flaky: [],
  quarantined: [],
});

const SCOPE: OwnedScope = { phases: ['e2e', 'lint'], whole: true };

describe('a measurement 10db owns', () => {
  // Value: protects=a measurement criterion is credited only by 10db's numbers at landing, and only
  // where 10db can time it; fails_when=a product criterion about a step or job reads as the gate's
  // own timing, an owned criterion over its bound reads met, or a missing timing raises a card;
  // why_new=pure rule table; no_claim=lane-measured numbers are true
  it.each([
    ['The full gate finishes in under 15 minutes', null, 900],
    ['The gate completes in under 15 minutes', null, 900],
    ['make gate runs in less than 20 min', null, 1200],
    ['The full check takes no more than 1.5 hours', null, 5400],
    ['The full suite finishes within 1 hour', null, 3600],
    ['The full gate finishes within 1h', null, 3600],
    ['The full gate runs in 20 minutes or less', null, 1200],
    ['The CI run finishes in under 30 minutes', null, 1800],
    ['The CI pipeline takes at most 45 min', null, 2700],
    ['the e2e step takes at most 300 s', 'e2e', 300],
    ['the lint job finishes in under 90 seconds', 'lint', 90],
    ['e2e in the gate takes no more than 5 minutes', 'e2e', 300],
  ])('owns %j', (criterion, phase, limitSeconds) => {
    expect(ownedMeasureOf(criterion, SCOPE)).toEqual({ phase, limitSeconds });
  });

  it.each([
    'the fast check finishes in under 2 minutes',
    'the check finishes in under 2 minutes',
    'The changed check takes at most 30 seconds',
    'precheck finishes in under 1 minute',
    'the page loads in under 2 s',
    'The login step completes in under 3 seconds',
    'The onboarding step takes no more than 2 minutes',
    'The import job finishes in under 10 minutes',
    'Each CI step finishes in under 5 minutes',
    'The CI image build completes in under 3 minutes',
    'the unit step takes at most 4 minutes',
    'the gate output is under 1 MB',
  ])('leaves %j to the lane', (criterion) => {
    expect(ownedMeasureOf(criterion, SCOPE)).toBeNull();
  });

  it('owns nothing without a scope, no phase the check has not shown and no untimed whole', () => {
    const gate = 'The full gate finishes in under 15 minutes';
    expect(ownedMeasureOf(gate, null)).toBeNull();
    expect(ownedMeasureOf(gate, { ...SCOPE, whole: false })).toBeNull();
    expect(
      ownedMeasureOf('the e2e step takes at most 300 s', { phases: [], whole: true }),
    ).toBeNull();
    expect(ownedMeasureOf(gate, { phases: [], whole: true })).toEqual({
      phase: null,
      limitSeconds: 900,
    });
    expect(gateBoundOf('the e2e step takes at most 300 s')).toEqual({
      phase: 'e2e',
      limitSeconds: 300,
    });
  });

  it('is read from the landing: over, under, a missing phase and a missing check', () => {
    const gate = 'The full gate finishes in under 15 minutes';
    const e2e = 'the e2e step takes at most 300 s';
    const phases = [{ name: 'e2e', seconds: 310 }];
    expect(ownedMeasureMet(gate, landing(check(899, phases))).verdict).toBe(AcceptanceVerdict.Met);
    const over = ownedMeasureMet(gate, landing(check(901, phases)));
    expect(over.verdict).toBe(AcceptanceVerdict.NotMet);
    expect(over.note).toContain('abcdef012');
    expect(ownedMeasureMet(e2e, landing(check(10, phases))).verdict).toBe(AcceptanceVerdict.NotMet);
    expect(ownedMeasureMet(e2e, landing(check(10, [{ name: 'lint', seconds: 3 }]))).verdict).toBe(
      AcceptanceVerdict.Unread,
    );
    expect(ownedMeasureMet(e2e, landing(check(10, null))).verdict).toBe(AcceptanceVerdict.Unread);
    expect(ownedMeasureMet(gate, landing(null)).verdict).toBe(AcceptanceVerdict.Unread);
  });

  it('is read from a pull request landing’s required checks, saying what they lack', () => {
    const gate = 'The CI run finishes in under 15 minutes';
    const e2e = 'the e2e step takes at most 300 s';
    const merged = (read: LandingDetail['check']): LandingDetail => ({
      ...landing(read),
      route: 'pull_request',
    });
    const timed = check(901, [{ name: 'E2E', seconds: 300 }]);
    expect(ownedMeasureMet(gate, merged(timed)).verdict).toBe(AcceptanceVerdict.NotMet);
    expect(ownedMeasureMet(e2e, merged(timed)).verdict).toBe(AcceptanceVerdict.Met);
    const untimed = { ...timed, durationMs: null, phases: [] };
    const whole = ownedMeasureMet(gate, merged(untimed));
    expect(whole.verdict).toBe(AcceptanceVerdict.Unread);
    expect(whole.note).toContain('a required check reports no start and finish time');
    expect(ownedMeasureMet(e2e, merged(untimed)).note).toContain('no required check of that name');
    expect(ownedMeasureMet(gate, merged(null)).note).toContain('did not pass on the merged head');
  });

  it('credits a landing only when it and the run are verified', () => {
    expect(landingCredited({ landing: landing(null), runVerified: true })).toBe(true);
    expect(landingCredited({ landing: landing(null, false), runVerified: true })).toBe(false);
    expect(landingCredited({ landing: landing(null), runVerified: false })).toBe(false);
    expect(landingCredited({ landing: null, runVerified: true })).toBe(false);
  });
});

describe('the checklist line a lane drafts', () => {
  it('reads the last line for the criterion, ignoring dressing and quotes', () => {
    const report = [
      'Done.',
      '- Checklist: "The spec gives the caps" :: old text',
      '**Checklist:** The spec gives the caps. :: Open the spec and compare its caps with the table.',
      'Checklist: another criterion :: not this',
    ].join('\n');
    expect(checklistTextOf(report, 'The spec gives the caps')).toBe(
      'Open the spec and compare its caps with the table.',
    );
    expect(checklistTextOf(report, 'unnamed')).toBeNull();
  });
});

it('matches a recorded criterion apart from its closing full stops, without stalling on a run of dots', () => {
  const record = (criterion: string) =>
    `Measurement: ${criterion}\nValues: 3 s\nMethod: timed it\nWhere: the lane`;
  expect(measurementOf(record('The page loads...'), 'The page loads')?.kind).toBe(
    MeasurementKind.Measured,
  );
  expect(measurementOf(record(`${'.'.repeat(200_000)}x`), 'The page loads')).toBeNull();
});
