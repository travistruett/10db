import { SkipKind, WorkstreamFailure } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { blockedBySetup, failureCauseLine } from './failure-cause';

// A failed-run card once blamed the work for a base conflict and a refused claim.
describe('the cause a failed-run card names', () => {
  it('blames 10db setup when the last claim was refused', () => {
    expect(blockedBySetup({ skips: [], lastClaimRefused: true })).toBe(true);
  });

  it("blames 10db setup when a check command can't run in the lane", () => {
    expect(
      blockedBySetup({
        skips: [SkipKind.WebOrMcp, SkipKind.CantRunInLane],
        lastClaimRefused: false,
      }),
    ).toBe(true);
  });

  it("keeps a block the work's when only other calls were skipped", () => {
    expect(blockedBySetup({ skips: [SkipKind.WebOrMcp], lastClaimRefused: false })).toBe(false);
  });

  it('says setup only for a setup block, and blames no one for a rejected review', () => {
    expect(failureCauseLine(WorkstreamFailure.Blocked, true)).toBe(
      "Cause: 10db's setup, not the work itself.",
    );
    expect(failureCauseLine(WorkstreamFailure.Blocked)).toBe("Cause: the task's own work.");
    expect(failureCauseLine(WorkstreamFailure.RejectedAtLimit, true)).toBe(
      'Cause: not known. A review finding is a reported concern, not a proven defect.',
    );
  });
});
