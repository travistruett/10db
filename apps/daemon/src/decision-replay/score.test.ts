import { describe, expect, it } from 'vitest';
import { agrees } from './score';

describe('whether a replayed answer agrees with what happened', () => {
  it('agrees with a confirmed answer only when it is the same one', () => {
    expect(agrees({ right: 'yes' }, 'yes', ['yes', 'no'])).toBe(true);
    expect(agrees({ right: 'yes' }, 'no', ['yes', 'no'])).toBe(false);
  });

  it('disagrees with an overridden answer only where two options leave one other', () => {
    expect(agrees({ wrong: 'ask' }, 'ask', ['ask', 'self', 'none'])).toBe(false);
    expect(agrees({ wrong: 'yes' }, 'no', ['yes', 'no'])).toBe(true);
    expect(agrees({ wrong: 'ask' }, 'self', ['ask', 'self', 'none'])).toBeNull();
  });
});
