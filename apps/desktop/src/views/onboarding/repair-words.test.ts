import { describe, expect, it } from 'vitest';
import { foldedSteps } from './repair-words';

describe('foldedSteps', () => {
  it('words known steps, relative to the copy, folds repeats and keeps unknown lines whole', () => {
    const folded = foldedSteps([
      'Edit: /Users/me/.10db/worktrees/work-out-app/AGENTS.md',
      'Edit: /Users/me/.10db/worktrees/work-out-app/AGENTS.md',
      'mcp__10db__commit: 10db.commit',
      'Bash: bash',
      'mcp__10db__prove_app: 10db.prove_app',
      'I think the port is wrong.',
    ]);
    expect(folded.map((s) => [s.verb, s.target, s.count])).toEqual([
      ['Changed', 'AGENTS.md', 2],
      ['Committed', null, 1],
      ['Ran a command', null, 1],
      ['Proved the app', null, 1],
      ['I think the port is wrong.', null, 1],
    ]);
  });
});
