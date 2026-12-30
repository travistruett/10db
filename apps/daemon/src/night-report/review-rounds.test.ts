import {
  currentStep,
  Effort,
  mintId,
  NewRisk,
  Rigor,
  StepRole,
  Verdict,
  type StepFinding,
  type StepResult,
  type WorkstreamStep,
} from '@10db/contracts';
import {
  createTestStore,
  insertTask,
  insertWorkstream,
  patchWorkstream,
  seedProject,
  setPlaybook,
} from '@10db/db';
import { describe, expect, it, onTestFinished } from 'vitest';
import { rowProcess } from '../routing';
import { playbookInputs } from '../team';
import { applyReviewRoundsSizing, readReviewRoundsReport, sizeReviewRounds } from './review-rounds';

const blocker = (over: Partial<StepFinding>): StepFinding => ({
  blocking: true,
  class: null,
  location: null,
  text: 'a defect',
  earlier: null,
  fromFix: false,
  newRisk: null,
  ...over,
});

const verdict = (minute: number, finding: StepFinding | null): StepResult => ({
  summary: 'notes',
  verdict: finding === null ? Verdict.Approve : Verdict.Reject,
  sessionId: mintId('Session'),
  at: `2026-12-06T00:${String(minute).padStart(2, '0')}:00.000Z`,
  findings: finding === null ? [] : [finding],
});

const REPEAT = blocker({ earlier: 1 });
const MISSED = blocker({ newRisk: NewRisk.Security });

/** A review step rejected twice, the second time for `second`, then given a third verdict. */
function pastTheLimit(second: StepFinding, third: StepFinding | null): WorkstreamStep {
  return {
    ...currentStep({ steps: [], stepIndex: 0, model: 'a-model', effort: Effort.Medium }),
    role: StepRole.Review,
    earlier: [verdict(1, blocker({})), verdict(2, second)],
    result: verdict(3, third),
  };
}

describe('sizing the default review rounds', () => {
  const runs = (steps: readonly WorkstreamStep[]) =>
    steps.map((step) => ({ taskId: mintId('Task'), rigor: Rigor.Standard, steps: [step] }));
  const times = (n: number, second: StepFinding, third: StepFinding | null) =>
    Array.from({ length: n }, () => pastTheLimit(second, third));

  it.each([
    ['one more round mostly converges on repeats', times(5, REPEAT, null), { standard: 2 }],
    ['too few tasks went past the limit', times(4, REPEAT, null), {}],
    [
      'half of them still ended rejected',
      [...times(3, REPEAT, null), ...times(3, REPEAT, REPEAT)],
      {},
    ],
    ['the late blockers were mostly new problems', times(5, MISSED, null), {}],
  ])('%s', (_, steps, sized) => {
    expect(sizeReviewRounds(runs(steps))).toEqual(sized);
  });
});

describe('the review rounds 10db computes from its own runs', () => {
  it('counts them, raises the default the playbook reads, and leaves a builder row alone', () => {
    const { store, close } = createTestStore();
    onTestFinished(close);
    const project = seedProject(store);
    for (let i = 0; i < 5; i += 1)
      store.write((ctx) => {
        const task = insertTask(ctx, project.id, {
          title: `task ${String(i)}`,
          acceptanceCriteria: ['it works'],
          areas: ['api'],
          rigor: Rigor.Standard,
        });
        const run = insertWorkstream(ctx, task.id, {
          first: { model: 'a-model', effort: Effort.Medium },
        });
        patchWorkstream(ctx, run.id, null, { steps: [pastTheLimit(REPEAT, null)] });
      });
    const rounds = () =>
      rowProcess(Rigor.Standard, playbookInputs(store.db, project.id).playbook).reviewRounds;
    expect(rounds()).toBe(1);

    const report = readReviewRoundsReport(store.db);
    expect(report.tasks).toBe(5);
    expect(report.rows).toMatchObject([
      { role: 'review', rigor: 'standard', round: 1, verdicts: 5, rejections: 5, stopped: 0 },
      { round: 2, verdicts: 5, blocking: 5, repeat: 5, newRisk: 0 },
      { round: 3, verdicts: 5, rejections: 0, stopped: 5, endedRejected: 0 },
    ]);

    applyReviewRoundsSizing(store);
    expect(rounds()).toBe(2);

    store.write((ctx) =>
      setPlaybook(ctx, null, { rows: [{ rigor: Rigor.Standard, reviewRounds: 1 }] }),
    );
    expect(rounds()).toBe(1);
  });
});
