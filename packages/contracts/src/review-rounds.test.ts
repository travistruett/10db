import { describe, expect, it } from 'vitest';
import {
  findingsRefusal,
  joinsFix,
  mintId,
  reviewRound,
  StepFinding,
  StepRole,
  Verdict,
  type StepResult,
} from './index';

const finding = (over: Partial<StepFinding> = {}): StepFinding =>
  StepFinding.parse({ blocking: true, text: 'The empty state has no test.', ...over });
const ask = (over: Partial<Parameters<typeof findingsRefusal>[0]>) =>
  findingsRefusal({
    role: StepRole.Review,
    verdict: Verdict.Reject,
    findings: [finding()],
    round: 1,
    earlierBlockers: 0,
    fixingClasses: new Set(),
    ...over,
  });

describe('which review findings are refused', () => {
  it('refuses the six cases by their rule and accepts a scoped blocker, a new-risk blocker and an approval', () => {
    expect(ask({ role: StepRole.Implement })).toMatch(/Only a review/);
    expect(ask({ findings: [finding({ blocking: false })] })).toMatch(/at least one finding/);
    expect(ask({ verdict: Verdict.Approve })).toMatch(/approval cannot carry/);
    expect(ask({ round: 2, earlierBlockers: 1 })).toMatch(/Finding 1 blocks without saying why/);
    expect(ask({ round: 1, findings: [finding({ earlier: 1 })] })).toMatch(/round 1/);
    expect(ask({ round: 2, earlierBlockers: 1, findings: [finding({ earlier: 2 })] })).toMatch(
      /earlier finding 2/,
    );
    expect(
      ask({
        verdict: Verdict.Approve,
        findings: [finding({ blocking: false, newRisk: 'security' })],
      }),
    ).toMatch(/Finding 1 is not blocking/);

    expect(ask({ round: 2, earlierBlockers: 2, findings: [finding({ earlier: 2 })] })).toBeNull();
    expect(ask({ round: 2, findings: [finding({ fromFix: true })] })).toBeNull();
    expect(ask({ round: 2, findings: [finding({ newRisk: 'data_loss' })] })).toBeNull();
    expect(ask({ verdict: Verdict.Approve, findings: [finding({ blocking: false })] })).toBeNull();

    const fixingClasses = new Set(['sudo-spelling']);
    expect(
      ask({ round: 2, fixingClasses, findings: [finding({ class: 'sudo-spelling' })] }),
    ).toBeNull();
    expect(ask({ round: 2, fixingClasses, findings: [finding({ class: 'other' })] })).toMatch(
      /Finding 1 blocks without saying why/,
    );
  });

  it('joins only a rejection whose every blocker is a missed instance of a class already sent back', () => {
    const rejected = (
      findings: Partial<StepFinding>[],
      over: Partial<StepResult> = {},
    ): StepResult => ({
      summary: 'Notes.',
      verdict: Verdict.Reject,
      sessionId: mintId('Session'),
      at: '2026-01-01T00:00:00.000Z',
      findings: findings.map(finding),
      ...over,
    });
    const sudo = { class: 'sudo-spelling' };
    const first = rejected([sudo]);
    expect(joinsFix(rejected([sudo, sudo]), [first])).toBe(true);
    expect(reviewRound({ earlier: [first, rejected([sudo])] })).toBe(2);

    // The first of a class, a failed fix, a mixed rejection, one with no class and one never sent back.
    expect(joinsFix(first, [])).toBe(false);
    expect(joinsFix(rejected([{ ...sudo, earlier: 1 }]), [first])).toBe(false);
    expect(joinsFix(rejected([sudo, { class: 'other', fromFix: true }]), [first])).toBe(false);
    expect(joinsFix(rejected([{ fromFix: true }]), [rejected([{}])])).toBe(false);
    expect(joinsFix(rejected([sudo]), [rejected([sudo], { followUps: [] })])).toBe(false);
  });
});
