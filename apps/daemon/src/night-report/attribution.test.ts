import { describe, expect, it } from 'vitest';
import {
  OWNED_MEASURE_NOTE,
  type BatchId,
  type ProjectId,
  type TaskId,
  type WorkstreamId,
} from '@10db/contracts';
import type { NightReportBatch, NightReportInputs, NightReportRunRows } from '@10db/db';
import { createRootResolver, judgeLanding, judgeRunLanding, Landing } from './attribution';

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
  acceptance: [],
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
  prMergedAt: '2026-12-05T01:00:00.000Z',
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
    const builderTask = task(8, 'Fix the flaky workbench thread test');
    const gateFix = task(9, 'Fix the gate: it fails · Add the widget');
    const unowned = task(6, 'Fix the failing check in a.ts, b.ts');
    const roundTwo = task(7, 'Resolve the open findings of "Add the widget" (round 2)');
    const recorded = task(5, 'Anything');
    const sentBack = task(
      10,
      'Meet the acceptance criteria of Add the widget (round 2)',
      '2026-12-10T00:00:00.000Z',
    );
    const inputs: NightReportInputs = {
      projects: [],
      tasks: [
        root,
        finding,
        ciFix,
        flaky,
        recorded,
        unowned,
        roundTwo,
        builderTask,
        gateFix,
        sentBack,
      ],
      followUpSources: [{ taskId: recorded.id, sourceTaskId: root.id }],
      runs: [run(1, root.id, 'bat_a'), run(2, ciFix.id, 'bat_fix')],
      batches: [batch('bat_a'), batch('bat_fix', { ciFixOf: 'bat_a' as BatchId })],
      cards: [],
      assumptions: [],
      openAsks: [],
      accountUse: [],
    };
    const rootOf = createRootResolver(inputs);

    expect(rootOf(root.id)).toEqual({ root: root.id, loopFiled: false });
    expect(rootOf(recorded.id)).toEqual({ root: root.id, loopFiled: true });
    expect(rootOf(finding.id)).toEqual({ root: root.id, loopFiled: true });
    expect(rootOf(ciFix.id)).toEqual({ root: root.id, loopFiled: true });
    expect(rootOf(flaky.id)).toEqual({ root: null, loopFiled: true });
    expect(rootOf(builderTask.id)).toEqual({ root: builderTask.id, loopFiled: false });
    expect(rootOf(gateFix.id)).toEqual({ root: null, loopFiled: true });
    expect(rootOf(unowned.id)).toEqual({ root: null, loopFiled: true });
    expect(rootOf(roundTwo.id)).toEqual({ root: root.id, loopFiled: true });
    expect(rootOf(sentBack.id)).toEqual({ root: root.id, loopFiled: true });

    const pr = (over: Partial<NightReportBatch>) => judgeLanding(batch('a', over));
    expect(pr({})).toEqual({ landing: Landing.Verified, at: '2026-12-05T01:00:00.000Z' });
    expect(pr({ prRequiredState: 'pending', autoMerge: true }).landing).toBe(Landing.Verified);
    expect(pr({ prRequiredState: 'failing', autoMerge: true }).landing).toBe(Landing.Unverified);
    expect(pr({ prRequiredState: 'pending' }).landing).toBe(Landing.Unverified);
    expect(pr({ prRequiredState: 'failing', prChecks: 'passing' }).landing).toBe(
      Landing.Unverified,
    );
    expect(pr({ prState: 'open' }).landing).toBe(Landing.None);
    // A merge nobody dated falls in no night; when the pull request opened is not when it landed.
    expect(pr({ prMergedAt: null }).at).toBeNull();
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

  type Row = NightReportRunRows['acceptance'][number];
  type Verdict = Row['criteria'][number]['verdict'];
  const owned = 'the gate finishes in under 1 minute';
  const before: Row = {
    atLanding: false,
    criteria: [{ criterion: owned, verdict: 'unread', note: OWNED_MEASURE_NOTE }],
  };
  const atLanding = (verdict: Verdict): Row => ({
    atLanding: true,
    criteria: [
      { criterion: owned, verdict, note: 'numbers' },
      // A criterion the judge read is not one 10db timed.
      { criterion: 'it works', verdict: 'not_met', note: 'read' },
    ],
  });

  it.each<[string, Row[], Landing, { criteria?: string[]; accepted?: string[] }?]>([
    ['a run with nothing to time', [], Landing.Verified],
    ['a target met at landing', [before, atLanding('met')], Landing.Verified],
    ['a target not met at landing', [before, atLanding('not_met')], Landing.TargetNotMet],
    ['a target the landing could not read', [before, atLanding('unread')], Landing.TargetUnread],
    ['a target no landing read', [before], Landing.TargetUnread],
    [
      'a target the builder accepted before landing',
      [before],
      Landing.Verified,
      { accepted: [owned] },
    ],
    [
      'a target accepted after a landing that did not meet it',
      [before, atLanding('not_met')],
      Landing.Verified,
      { accepted: [owned] },
    ],
    [
      'a target dropped from the task after landing',
      [before, atLanding('not_met')],
      Landing.Verified,
      { criteria: ['it works'] },
    ],
    [
      'a criterion a later attempt left to the lane',
      [
        before,
        { atLanding: false, criteria: [{ criterion: owned, verdict: 'not_met', note: 'read' }] },
      ],
      Landing.Verified,
    ],
  ])('judges %s', (_name, acceptance, landing, task = {}) => {
    const standing = () => ({
      criteria: task.criteria ?? [owned, 'it works'],
      accepted: new Set(task.accepted),
    });
    expect(judgeRunLanding(batch('a'), { acceptance }, standing).landing).toBe(landing);
  });
});
