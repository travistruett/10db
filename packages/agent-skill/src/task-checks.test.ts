import { describe, expect, it } from 'vitest';
import { patchProblems } from './task-checks';

describe('the checks on a task edit', () => {
  // Value: protects=the CLI refuses a criterion that only names a process and names it; fails_when=such a
  // criterion is accepted, or the refusal drops the criterion; why_new=the escaped bug: lanes filed process
  // criteria that no change could make true; no_claim=every process wording is refused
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
