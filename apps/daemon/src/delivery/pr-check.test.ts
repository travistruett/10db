import { describe, expect, it } from 'vitest';
import { PhaseStatus } from '@10db/contracts';
import type { RequiredRun } from '../github';
import { checkOfRequiredRuns } from './pr-check';

/** A run from `from` to `to`, in seconds after the first start. */
const ran = (name: string, from: number | null, to: number | null): RequiredRun => ({
  name,
  skipped: false,
  startedAt: from === null ? null : 1_000_000 + from * 1000,
  completedAt: to === null ? null : 1_000_000 + to * 1000,
});
const skipped = (name: string): RequiredRun => ({
  name,
  skipped: true,
  startedAt: null,
  completedAt: null,
});
const passed = (name: string, seconds: number) => ({ name, seconds, status: PhaseStatus.Passed });
const LONG = 'n'.repeat(65);

describe('the check a pull request’s required runs make', () => {
  it.each([
    {
      of: 'overlapping runs, from the first start to the last finish',
      runs: [ran('build', 0, 90.2), ran('lint', 30, 120)],
      durationMs: 120_000,
      phases: [passed('build', 91), passed('lint', 90)],
    },
    {
      of: 'a name run twice, timed by its longest',
      runs: [ran('test', 0, 40), ran('test', 50, 150)],
      durationMs: 150_000,
      phases: [passed('test', 100)],
    },
    {
      of: 'a skipped run, which takes no part in the span',
      runs: [ran('build', 0, 60), skipped('docs')],
      durationMs: 60_000,
      phases: [passed('build', 60), { name: 'docs', seconds: 0, status: PhaseStatus.Skipped }],
    },
    {
      of: 'a name too long to keep, which still counts in the span',
      runs: [ran('build', 0, 10), ran(LONG, 0, 70)],
      durationMs: 70_000,
      phases: [passed('build', 10)],
    },
    {
      of: 'an untimed run, which leaves the whole unknown',
      runs: [
        ran('build', 0, 60),
        ran('status', null, null),
        ran('twice', 0, 5),
        ran('twice', 1, null),
      ],
      durationMs: null,
      phases: [passed('build', 60)],
    },
    {
      of: 'a run that ends before it starts',
      runs: [ran('build', 0, 60), ran('odd', 30, 10)],
      durationMs: null,
      phases: [passed('build', 60)],
    },
    {
      of: 'nothing but skipped runs',
      runs: [skipped('docs')],
      durationMs: null,
      phases: [{ name: 'docs', seconds: 0, status: PhaseStatus.Skipped }],
    },
  ])('times $of', ({ runs, durationMs, phases }) => {
    expect(checkOfRequiredRuns(runs, 'head1')).toMatchObject({
      head: 'head1',
      durationMs,
      phases,
    });
  });
});
