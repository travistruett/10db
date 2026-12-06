import { describe, expect, it } from 'vitest';
import { flakeCountOf } from './flaky-tests';
import { passesUnderQuarantine } from './quarantine';

// Value: protects=only quarantined files pass a red check, never in their fix's run, only under the policy;
// fails_when=a non-quarantined failure passes, or the fix task passes with its test red;
// why_new=pure rule table deciding a check verdict; no_claim=pytest projects
describe('quarantine rules', () => {
  const failing = (...files: string[]) => files.map((file) => ({ file }));
  const set = new Set(['a.test.ts', 'b.test.ts']);

  it('passes only when every failing test is in a quarantined file, and never for none', () => {
    expect(passesUnderQuarantine(failing('a.test.ts', 'b.test.ts'), set)).toBe(true);
    expect(passesUnderQuarantine(failing('a.test.ts', 'c.test.ts'), set)).toBe(false);
    expect(passesUnderQuarantine([], set)).toBe(false);
  });

  it('counts a fresh flaky task as one flake and each later entry as one more', () => {
    expect(flakeCountOf('A test failed.')).toBe(1);
    expect(
      flakeCountOf('x\n\nFlaked again (2 times so far):\n- y\n\nFlaked again (3 times so far):'),
    ).toBe(3);
  });
});
