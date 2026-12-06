import { StepRole } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { builtNothing } from './built-nothing';

describe('builtNothing', () => {
  it('is true for a review or QA step over a run with no commits, and false when git could not count them', () => {
    expect(builtNothing({ role: StepRole.Review, commits: 0 })).toBe(true);
    expect(builtNothing({ role: StepRole.Qa, commits: 0 })).toBe(true);
    expect(builtNothing({ role: StepRole.Review, commits: null })).toBe(false);
    expect(builtNothing({ role: StepRole.Review, commits: 1 })).toBe(false);
    expect(builtNothing({ role: StepRole.PlanReview, commits: 0 })).toBe(false);
  });
});
