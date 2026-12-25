import { describe, expect, it } from 'vitest';
import { patchProblems } from './task-checks';

describe('the checks on a task edit', () => {
  // Lanes once filed process criteria that no change could make true.
  it('refuses an acceptance criterion that only names a process, naming it', () => {
    const process = 'Run the related checks, type checks, lint and independent review';
    const problems = patchProblems({ acceptanceCriteria: [process] }, []);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(`acceptanceCriteria: "${process}" only names a process`);
    expect(
      patchProblems({ acceptanceCriteria: ['The API answers 404 for an unknown id'] }, []),
    ).toEqual([]);
  });
});
