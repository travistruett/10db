import { describe, expect, it } from 'vitest';
import { carriesUrgentFix } from './urgent-fix';

describe('carriesUrgentFix', () => {
  it.each([
    ['fix(daemon): free a stuck lane (#12)', true],
    ['fix: a prerequisite counts once it merges (#13)', true],
    ['fix(daemon)!: drop a broken column', true],
    ['fix!: stop losing saved work', true],
    ['fix(desktop): align the header', false],
    ['feat(daemon): free lanes pull the next task', false],
    ['chore: mention fix: in the notes', false],
  ])('%s → %s', (subject, urgent) => {
    expect(carriesUrgentFix([subject])).toBe(urgent);
  });

  it('is urgent when any one commit is', () => {
    expect(carriesUrgentFix(['feat: a', 'fix(daemon): b'])).toBe(true);
    expect(carriesUrgentFix([])).toBe(false);
  });
});
