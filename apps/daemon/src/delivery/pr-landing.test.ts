import { RequiredChecksState, type RequiredChecksDto } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { requiredGreenOf } from './pr-landing';

// Value: protects=a merged pull request reads verified only when its required checks passed on the head
// that merged; fails_when=a pending, unread or other-head check, or an auto-merge, reads green;
// why_new=pure rule table deciding a landing's verdict; no_claim=what GitHub reports for a rollup
describe('requiredGreenOf', () => {
  const read = (
    state: RequiredChecksDto['state'],
    head: string | null = 'merged',
  ): RequiredChecksDto => ({
    state,
    failing: [],
    pending: [],
    cancelled: [],
    head,
  });

  it('is green only for a passing read of the merged head', () => {
    const input = { headSha: 'merged' };
    expect(requiredGreenOf(read(RequiredChecksState.Passing), input)).toBe(true);
    expect(requiredGreenOf(read(RequiredChecksState.Passing, 'older'), input)).toBe(false);
    expect(requiredGreenOf(read(RequiredChecksState.Passing, null), input)).toBe(false);
    expect(requiredGreenOf(read(RequiredChecksState.Pending), input)).toBe(false);
    expect(requiredGreenOf(read(RequiredChecksState.Failing), input)).toBe(false);
    expect(requiredGreenOf(read(RequiredChecksState.Cancelled), input)).toBe(false);
    expect(requiredGreenOf(null, input)).toBe(false);
    expect(requiredGreenOf(read(RequiredChecksState.None), input)).toBeNull();
  });
});
