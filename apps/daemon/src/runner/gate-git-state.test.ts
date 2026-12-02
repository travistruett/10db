import { describe, expect, it } from 'vitest';
import { gateReadGitState } from './gate-git-state';

describe('gateReadGitState', () => {
  it('names a failure on git state and not one on the code', () => {
    expect(gateReadGitState('error: working tree has uncommitted changes')).toBe(true);
    expect(gateReadGitState('git diff --exit-code failed: generated files drifted')).toBe(true);
    expect(gateReadGitState('fatal: ambiguous argument HEAD~1')).toBe(true);
    expect(gateReadGitState('app/models.py:12:101: E501 line too long (104 > 100)')).toBe(false);
    expect(gateReadGitState('FAIL src/a.test.ts > adds\nAssertionError: expected 2 to be 3')).toBe(
      false,
    );
  });
});
