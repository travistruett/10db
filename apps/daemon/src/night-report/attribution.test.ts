import { describe, expect, it } from 'vitest';
import type { BatchId, ProjectId, TaskId, WorkstreamId } from '@10db/contracts';
import type { NightReportBatch, NightReportInputs, NightReportRunRows } from '@10db/db';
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
  prRequiredState: null,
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
    const recorded = task(5, 'Anything');
    const inputs: NightReportInputs = {
      projects: [],
      tasks: [root, finding, ciFix, flaky, recorded],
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

    expect(judgeLanding(batch('a'), 'pull_request')).toBe(Landing.Verified);
    expect(judgeLanding(batch('a', { prChecks: 'failing' }), 'pull_request')).toBe(
      Landing.Unverified,
    );
    expect(judgeLanding(batch('a', { prState: 'closed' }), 'pull_request')).toBe(Landing.None);
    expect(judgeLanding(batch('a', { gateExitCode: 0 }), 'local')).toBe(Landing.Verified);
    expect(judgeLanding(batch('a', { gateExitCode: 2 }), 'local')).toBe(Landing.Unverified);
    expect(judgeLanding(batch('a', { state: 'ABANDONED' }), 'local')).toBe(Landing.None);
  });
});
