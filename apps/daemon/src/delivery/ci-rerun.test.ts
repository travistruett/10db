import type { RequiredCheckJobDto } from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { CHECKS_START_MS, ciRerunStep, type CiRerunStep } from './ci-rerun';
import type { FailedRerunRecord } from './notices';

const job = (name: string, jobId: string, runId: string | null = '1'): RequiredCheckJobDto => ({
  name,
  link: null,
  jobId,
  runId,
  description: null,
});

const AT = 1_000_000;
const ran: FailedRerunRecord = {
  runs: ['1'],
  jobs: ['77'],
  names: ['build'],
  at: AT,
  outcome: 'rerun',
};

describe('ciRerunStep', () => {
  const rows: {
    name: string;
    record: FailedRerunRecord | null;
    change: RequiredCheckJobDto[];
    failing: RequiredCheckJobDto[];
    pending: RequiredCheckJobDto[];
    cancelled?: RequiredCheckJobDto[];
    passed?: RequiredCheckJobDto[];
    now: number;
    step: CiRerunStep;
  }[] = [
    {
      name: 'no record, nothing of the change fails: nothing',
      record: null,
      change: [],
      failing: [job('build', '77')],
      pending: [],
      now: AT,
      step: { kind: 'none' },
    },
    {
      name: 'no record, the run still going: hold',
      record: null,
      change: [job('build', '77')],
      failing: [job('build', '77')],
      pending: [job('lint', '80')],
      now: AT,
      step: { kind: 'hold', names: ['build'] },
    },
    {
      name: 'no record: rerun each run once',
      record: null,
      change: [job('build', '77'), job('unit', '78'), job('e2e', '90', '2')],
      failing: [job('build', '77'), job('unit', '78'), job('e2e', '90', '2')],
      pending: [job('other', '95', '3')],
      now: AT,
      step: { kind: 'rerun', runs: ['1', '2'] },
    },
    {
      name: 'rerun: a new job of a rerun check fails: failed again',
      record: ran,
      change: [],
      failing: [job('build', '78')],
      pending: [],
      now: AT + 1,
      step: { kind: 'failedAgain' },
    },
    {
      name: 'rerun: a rerun check pending: hold',
      record: ran,
      change: [],
      failing: [],
      pending: [job('build', '78')],
      now: AT + 1,
      step: { kind: 'hold', names: ['build'] },
    },
    {
      name: 'rerun: only the old job listed, within the minutes: hold',
      record: ran,
      change: [],
      failing: [job('build', '77')],
      pending: [],
      now: AT + CHECKS_START_MS - 1,
      step: { kind: 'hold', names: ['build'] },
    },
    {
      name: 'rerun: only the old job listed, past the minutes: failed again',
      record: ran,
      change: [],
      failing: [job('build', '77')],
      pending: [],
      now: AT + CHECKS_START_MS,
      step: { kind: 'failedAgain' },
    },
    {
      name: 'rerun: a new job of the rerun run passed: flaked',
      record: ran,
      change: [],
      failing: [job('lint', '81')],
      pending: [],
      passed: [job('build', '78')],
      now: AT + 1,
      step: { kind: 'flaked', names: ['build'] },
    },
    {
      name: 'rerun: only a sibling is listed, the rerun check is absent: hold, it has not passed',
      record: ran,
      change: [],
      failing: [],
      pending: [],
      passed: [job('lint', '81')],
      now: AT + 140_000,
      step: { kind: 'hold', names: ['build'] },
    },
    {
      name: 'rerun: still absent past the minutes: unconfirmed',
      record: ran,
      change: [],
      failing: [],
      pending: [],
      passed: [job('lint', '81')],
      now: AT + CHECKS_START_MS,
      step: { kind: 'unconfirmed', names: ['build'] },
    },
    {
      name: "rerun: the old job or another run's job of the name is no replacement",
      record: ran,
      change: [],
      failing: [],
      pending: [],
      passed: [job('build', '77'), job('build', '90', '2')],
      now: AT + 1,
      step: { kind: 'hold', names: ['build'] },
    },
    {
      name: 'rerun: one of two names passed: the other is unconfirmed',
      record: { ...ran, jobs: ['77', '79'], names: ['build', 'unit'] },
      change: [],
      failing: [],
      pending: [],
      passed: [job('build', '78')],
      now: AT + CHECKS_START_MS,
      step: { kind: 'unconfirmed', names: ['unit'] },
    },
    {
      name: 'rerun: one name in two runs, one job replaced: not passed yet',
      record: { ...ran, runs: ['1', '2'], jobs: ['77', '90'] },
      change: [],
      failing: [],
      pending: [],
      passed: [job('build', '78')],
      now: AT + 1,
      step: { kind: 'hold', names: ['build'] },
    },
    {
      name: 'rerun: a rerun check cancelled: hold, it never passed',
      record: ran,
      change: [],
      failing: [],
      pending: [],
      cancelled: [job('build', '78')],
      now: AT + CHECKS_START_MS,
      step: { kind: 'hold', names: ['build'] },
    },
    {
      name: 'rerun: no checks listed, within the minutes: hold',
      record: ran,
      change: [],
      failing: [],
      pending: [],
      now: AT + CHECKS_START_MS - 1,
      step: { kind: 'hold', names: ['build'] },
    },
    ...(['failed', 'flaked', 'refused'] as const).map((outcome) => ({
      name: `${outcome}: a head is never rerun twice`,
      record: { ...ran, outcome },
      change: [job('build', '79')],
      failing: [job('build', '79')],
      pending: [],
      now: AT + 1,
      step: { kind: 'none' } as const,
    })),
  ];
  it.each(rows)('$name', (row) => {
    const { record, change, failing, pending, cancelled, passed, now, step } = row;
    expect(
      ciRerunStep({
        record,
        change,
        failing,
        pending,
        cancelled: cancelled ?? [],
        passed: passed ?? [],
        now,
      }),
    ).toEqual(step);
  });
});
