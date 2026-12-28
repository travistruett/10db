import { RequiredChecksState, type RequiredChecksDto } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { requiredGreenOf } from './pr-landing';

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
    expect(requiredGreenOf(null, input)).toBeNull();
    expect(requiredGreenOf(read(RequiredChecksState.None), input)).toBeNull();
  });
});
