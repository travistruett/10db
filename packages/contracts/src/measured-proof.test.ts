import { describe, expect, it } from 'vitest';
import { AcceptanceVerdict } from './acceptance';
import type { LandingDetail } from './landing-record';
import { landingCredited, ownedMeasureMet, ownedMeasureOf } from './measured-proof';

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

describe('a measurement 10db owns', () => {
  // Value: protects=a measurement criterion is credited only by 10db's numbers at landing;
  // fails_when=an owned criterion over its bound reads met, or a missing timing raises a card;
  // why_new=pure rule table; no_claim=lane-measured numbers are true
  it('is owned only when it bounds the full check or a named phase, and is read from the landing', () => {
    expect(ownedMeasureOf('The full gate finishes in under 15 minutes')).toEqual({
      phase: null,
      limitSeconds: 900,
    });
    expect(ownedMeasureOf('the e2e step takes at most 300 s')).toEqual({
      phase: 'e2e',
      limitSeconds: 300,
    });
    expect(ownedMeasureOf('the fast check finishes in under 2 minutes')).toBeNull();
    expect(ownedMeasureOf('the check finishes in under 2 minutes')).toBeNull();
    expect(ownedMeasureOf('the page loads in under 2 s')).toBeNull();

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

    expect(landingCredited({ landing: landing(null), runVerified: true })).toBe(true);
    expect(landingCredited({ landing: landing(null, false), runVerified: true })).toBe(false);
    expect(landingCredited({ landing: landing(null), runVerified: false })).toBe(false);
    expect(landingCredited({ landing: null, runVerified: true })).toBe(false);
  });
});
