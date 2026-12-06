import { describe, expect, it } from 'vitest';
import { findingsRefusal, StepFinding, StepRole, Verdict } from './index';

const finding = (over: Partial<StepFinding> = {}): StepFinding =>
  StepFinding.parse({ blocking: true, text: 'The empty state has no test.', ...over });
const ask = (over: Partial<Parameters<typeof findingsRefusal>[0]>) =>
  findingsRefusal({
    role: StepRole.Review,
    verdict: Verdict.Reject,
    findings: [finding()],
    round: 1,
    earlierBlockers: 0,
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
  });
});
