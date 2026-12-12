import { JudgeDecision, JudgeOutcome } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { outcomeText } from './decision-numbers';

describe('outcomeText', () => {
  it('says a stopped call that answered was not applied, not that it never answered', () => {
    const call = {
      decision: JudgeDecision.TaskMerge,
      outcome: JudgeOutcome.Stopped,
      model: 'jev-1',
      precedentId: null,
    };
    expect(outcomeText({ ...call, answer: 'one_task' })).toBe('Answered, but not applied');
    expect(outcomeText({ ...call, answer: null })).toBe('Stopped before it answered');
  });
});
