import { CeilingMeasure, mintId, type AutoCeilingTodayDto } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { autoCeilingCard } from './auto-ceiling-card';

const project = {
  id: mintId('Project'),
  name: 'Acme',
  autoCeilingUsd: 10,
  autoCeilingShare: 0.2,
  autoCeilingSessions: 20,
  movedFromAccountId: null,
};

const today = (over: Partial<AutoCeilingTodayDto>): AutoCeilingTodayDto => ({
  day: '2026-12-01',
  usd: 0,
  share: 0,
  unmeasured: 0,
  carryOns: 0,
  measure: CeilingMeasure.Sessions,
  reached: null,
  ...over,
});

const waiting = [{ title: 'Fix the gate' }, { title: 'Fix CI' }];

describe('the daily ceiling card', () => {
  it('says the limit in the brief, the waiting tasks in the body and what each answer does in the options, once each, for each measure', () => {
    const usd = autoCeilingCard({
      project,
      accountLabel: 'Bedrock',
      today: today({ usd: 20, carryOns: 1, measure: CeilingMeasure.Usd, reached: 'usd' }),
      waiting,
    });
    expect(usd.title).toBe("Auto-start hit today's limit. Carry on?");
    // The body names only the held tasks: the limit is the brief's, the reset its ifLeft's, and each
    // answer's effect the option's.
    expect(usd.body).toBe('Waiting: Fix the gate; Fix CI.');
    expect(usd.brief.happened).toBe('It has spent $20 today, its limit of $20.');
    expect(usd.brief.ifLeft).toContain('local midnight');
    expect(usd.options.map((o) => o.description)).toEqual([
      'Starts the 2 waiting tasks now and lets Auto-start do another $10 today.',
      'Keeps the tasks waiting. They start at local midnight, when the limit resets.',
    ]);

    const share = autoCeilingCard({
      project,
      accountLabel: 'Claude plan',
      today: today({ share: 0.2, measure: CeilingMeasure.Share, reached: 'share' }),
      waiting,
    });
    expect(share.brief.happened).toContain(
      "It has used 20% of the plan's limit today, up to its own limit of 20%.",
    );
    expect(share.options[0]?.description).toContain(
      "lets Auto-start do another 20% of the plan's limit today",
    );

    const sessions = autoCeilingCard({
      project,
      accountLabel: 'Claude plan',
      today: today({ unmeasured: 20, reached: 'sessions' }),
      waiting,
    });
    expect(sessions.brief.happened).toContain('It has started 20 sessions today, its limit.');
    expect(sessions.options[0]?.description).toContain(
      'lets Auto-start do another 20 sessions today',
    );

    const one = autoCeilingCard({
      project: { ...project, autoCeilingSessions: 1 },
      accountLabel: 'Claude plan',
      today: today({ unmeasured: 1, reached: 'sessions' }),
      waiting,
    });
    expect(one.brief.happened).toContain('It has started 1 session today, its limit.');
    expect(one.options[0]?.description).toContain('lets Auto-start do another 1 session today');
  });
});
