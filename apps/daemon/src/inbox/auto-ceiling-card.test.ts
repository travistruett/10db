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
  it('says what was counted, the limit, the waiting runs and what each answer does, for each measure', () => {
    const usd = autoCeilingCard({
      project,
      accountLabel: 'Bedrock',
      today: today({ usd: 20, carryOns: 1, measure: CeilingMeasure.Usd, reached: 'usd' }),
      waiting,
    });
    expect(usd.title).toBe('10db reached its daily limit in Acme');
    expect(usd.body).toBe(
      '10db has spent $20 by itself in Acme today, its limit of $20. ' +
        'Waiting: Fix the gate; Fix CI. ' +
        'Carry On Today starts the waiting runs now and lets 10db do another $10 by itself today. ' +
        'Wait Until Tomorrow leaves the waiting runs waiting until local midnight, then they start. ' +
        'Runs you or your agent start are never held.',
    );
    expect(usd.options.map((o) => o.description)).toEqual([
      'Starts the waiting runs now and lets 10db do another $10 by itself today',
      'Leaves the waiting runs waiting until local midnight, then they start',
    ]);

    const share = autoCeilingCard({
      project,
      accountLabel: 'Claude plan',
      today: today({ share: 0.2, measure: CeilingMeasure.Share, reached: 'share' }),
      waiting,
    });
    expect(share.body).toContain(
      "10db has used 20% of the plan's limit by itself in Acme today, its limit of 20%.",
    );
    expect(share.body).toContain("lets 10db do another 20% of the plan's limit by itself today.");

    const sessions = autoCeilingCard({
      project,
      accountLabel: 'Claude plan',
      today: today({ unmeasured: 20, reached: 'sessions' }),
      waiting,
    });
    expect(sessions.body).toContain('10db has started 20 runs by itself in Acme today, its limit.');
    expect(sessions.body).toContain('lets 10db do another 20 runs by itself today.');

    const one = autoCeilingCard({
      project: { ...project, autoCeilingSessions: 1 },
      accountLabel: 'Claude plan',
      today: today({ unmeasured: 1, reached: 'sessions' }),
      waiting,
    });
    expect(one.body).toContain('10db has started 1 run by itself in Acme today, its limit.');
    expect(one.body).toContain('lets 10db do another 1 run by itself today.');
  });
});
