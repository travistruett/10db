import { describe, expect, it } from 'vitest';
import { gateWords, isMechanicalGateFailure, type FailedCheck } from './failure-words';

const check = (over: Partial<FailedCheck>): FailedCheck => ({
  name: 'test',
  command: 'pnpm test',
  tests: [],
  log: null,
  ...over,
});

const budget = {
  file: 'src/agent-docs.test.ts',
  name: 'agent docs > keeps every AGENTS.md within its word budget',
};

describe('what a failed gate is', () => {
  it('is mechanical only when every failing check is format, lint or a word budget', () => {
    expect(isMechanicalGateFailure([check({ name: 'lint' })])).toBe(true);
    expect(isMechanicalGateFailure([check({ name: 'format-check' })])).toBe(true);
    expect(isMechanicalGateFailure([check({ tests: [budget] })])).toBe(true);
    expect(isMechanicalGateFailure([])).toBe(false);
    expect(isMechanicalGateFailure([check({})])).toBe(false);
    expect(isMechanicalGateFailure([check({ name: 'lint' }), check({ name: 'typecheck' })])).toBe(
      false,
    );
    expect(
      isMechanicalGateFailure([
        check({ tests: [budget, { file: 'src/a.test.ts', name: 'adds' }] }),
      ]),
    ).toBe(false);
  });

  it('names the file over its word budget, and tells the lane the check and its output', () => {
    const words = gateWords({
      exitCode: 1,
      checks: [check({ tests: [budget], log: '+   "apps/x/AGENTS.md: 5027 words",' })],
      line: 'AssertionError: expected [ …(1) ] to deeply equal []',
      quote: '+   "apps/x/AGENTS.md: 5027 words",',
    });
    expect(words.happened).toBe('apps/x/AGENTS.md is over its word budget, at 5027 words');
    expect(words.retryNote).toContain('test (`pnpm test`)');
    expect(words.retryNote).toContain('apps/x/AGENTS.md: 5027 words');
  });
});
