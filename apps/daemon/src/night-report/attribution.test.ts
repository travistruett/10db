import { describe, expect, it } from 'vitest';
import type { BatchId, ProjectId, TaskId, WorkstreamId } from '@10db/contracts';
import type { NightReportBatch, NightReportInputs, NightReportRunRows } from '@10db/db';
import { computeNightReport } from './compute';
import { createRootResolver, judgeLanding, Landing } from './attribution';

// The two rules the report's landings rest on: who an outcome is credited to, and whether a landing was verified.

const project = 'prj_1' as ProjectId;
const task = (n: number, title: string, at = `2026-12-0${String(n)}T00:00:00.000Z`) => ({
  id: `tsk_${String(n)}` as TaskId,
  projectId: project,
  title,
  createdAt: at,
});
const run = (n: number, taskId: TaskId, batchId: string): NightReportRunRows => ({
  id: `ws_${String(n)}` as WorkstreamId,
  taskId,
  projectId: project,
  batchId: batchId as BatchId,
  state: 'DONE',
  createdAt: '2026-12-01T00:00:00.000Z',
  shippedAtLimit: false,
  transitions: [],
  waits: [],
  sessions: [],
  handoffCauses: [],
  gates: [],
  commitTimes: [],
  rejects: 0,
});
const batch = (id: string, over: Partial<NightReportBatch> = {}): NightReportBatch => ({
  id: id as BatchId,
  projectId: project,
  state: 'SHIPPED',
  prState: 'merged',
  prChecks: 'passing',
  prRequiredState: 'passing',
  autoMerge: false,
  prUrl: 'https://github.com/o/r/pull/1',
  prCheckedAt: '2026-12-05T01:00:00.000Z',
  gates: [],
  gateExitCode: 0,
  ciFixOf: null,
  shippedAt: '2026-12-05T00:00:00.000Z',
  ...over,
});

describe('night report attribution', () => {
  it('credits loop-filed work to its root and counts only a landing whose own check was green', () => {
    const root = task(1, 'Add the widget');
    const finding = task(2, 'Resolve the open findings of "Add the widget"');
    const ciFix = task(3, 'Fix CI: gate-test-1 on Add the widget');
    const flaky = task(4, 'Fix flaky test file a.test.ts');
    const unowned = task(6, 'Fix the failing check in a.ts, b.ts');
    const roundTwo = task(7, 'Resolve the open findings of "Add the widget" (round 2)');
    const recorded = task(5, 'Anything');
    const inputs: NightReportInputs = {
      projects: [],
      tasks: [root, finding, ciFix, flaky, recorded, unowned, roundTwo],
      followUpSources: [{ taskId: recorded.id, sourceTaskId: root.id }],
      runs: [run(1, root.id, 'bat_a'), run(2, ciFix.id, 'bat_fix')],
      batches: [batch('bat_a'), batch('bat_fix', { ciFixOf: 'bat_a' as BatchId })],
      cards: [],
    };
    const rootOf = createRootResolver(inputs);

    expect(rootOf(root.id)).toEqual({ root: root.id, loopFiled: false });
    expect(rootOf(recorded.id)).toEqual({ root: root.id, loopFiled: true });
    expect(rootOf(finding.id)).toEqual({ root: root.id, loopFiled: true });
    expect(rootOf(ciFix.id)).toEqual({ root: root.id, loopFiled: true });
    expect(rootOf(flaky.id)).toEqual({ root: null, loopFiled: true });
    expect(rootOf(unowned.id)).toEqual({ root: null, loopFiled: true });
    expect(rootOf(roundTwo.id)).toEqual({ root: root.id, loopFiled: true });

    const pr = (over: Partial<NightReportBatch>) => judgeLanding(batch('a', over));
    expect(pr({})).toEqual({ landing: Landing.Verified, at: '2026-12-05T01:00:00.000Z' });
    expect(pr({ prRequiredState: 'pending', autoMerge: true }).landing).toBe(Landing.Verified);
    expect(pr({ prRequiredState: 'pending' }).landing).toBe(Landing.Unverified);
    expect(pr({ prRequiredState: 'failing', prChecks: 'passing' }).landing).toBe(
      Landing.Unverified,
    );
    expect(pr({ prState: 'open' }).landing).toBe(Landing.None);
    const local = { prUrl: null, prState: null, prRequiredState: null };
    const full = { command: 'make gate', exitCode: 2 };
    expect(pr({ ...local, gates: [{ ...full, exitCode: 0 }] }).landing).toBe(Landing.Verified);
    expect(
      pr({ ...local, gates: [full, { command: 'vitest a.test.ts', exitCode: 0 }] }).landing,
    ).toBe(Landing.Unverified);
    expect(pr({ ...local, gates: [full, { ...full, exitCode: 0 }] }).landing).toBe(
      Landing.Verified,
    );
    expect(pr({ state: 'ABANDONED' }).landing).toBe(Landing.None);
  });

  it('credits a root with its own landing only, never with a later follow-up landing', () => {
    const root = task(1, 'Add the widget');
    const followUp = task(2, 'Anything');
    const inputs: NightReportInputs = {
      projects: [{ id: project, name: 'p', delivery: 'pull_request', maxLanes: 2 }],
      tasks: [root, followUp],
      followUpSources: [{ taskId: followUp.id, sourceTaskId: root.id }],
      runs: [run(1, root.id, 'bat_a'), run(2, followUp.id, 'bat_b')],
      batches: [
        batch('bat_a', { prCheckedAt: '2026-12-01T12:00:00.000Z' }),
        batch('bat_b', { prCheckedAt: '2026-12-05T12:00:00.000Z' }),
      ],
      cards: [],
    };
    const verified = (since: string, until: string) =>
      computeNightReport(
        inputs,
        { since: new Date(since), until: new Date(until) },
        4,
      ).projects.map((p) => p.verifiedLandings);

    expect(verified('2026-12-05T00:00:00.000Z', '2026-12-06T00:00:00.000Z')).toEqual([]);
    expect(verified('2026-12-01T00:00:00.000Z', '2026-12-02T00:00:00.000Z')).toEqual([1]);
  });
});
