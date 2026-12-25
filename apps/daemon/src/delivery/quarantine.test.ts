import { describe, expect, it } from 'vitest';
import { passesUnderQuarantine } from './quarantine';

describe('quarantine rules', () => {
  const failing = (...files: string[]) => files.map((file) => ({ file }));
  const set = new Set(['a.test.ts', 'b.test.ts']);

  it('passes only when every failing test is in a quarantined file, and never for none', () => {
    expect(passesUnderQuarantine(failing('a.test.ts', 'b.test.ts'), set)).toBe(true);
    expect(passesUnderQuarantine(failing('a.test.ts', 'c.test.ts'), set)).toBe(false);
    expect(passesUnderQuarantine([], set)).toBe(false);
  });
});
