import { JudgeDecision, JudgeOutcome, type BatchDto, type TaskId } from '@10db/contracts';
import { listBatches, listJudgeCalls, listWorkstreams, patchProject } from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { systemClock } from '../clock';
import { createAutoStartNotices, flagFailedRun } from '../inbox';
import { createJudge } from '../judge';
import { StartGateAnswer } from '../linear';
import { silentLogger } from '../log';
import { cancelWorkstreamIn } from '../runner';
import { createLanePull } from '../scheduler';
import { members as batchMembers } from './batch-members';
import { shipTogetherOf, splitShipTogether } from './ship-together';
import { openRouterReading } from '../../test/fake-noul-answers';

let h: DeliveryHarness;
afterEach(() => {
  h.close();
});

describe('two Ready tasks the judge says ship together', () => {
  it.each([
    { split: 'queued', failed: false },
    // A failed run can't be cancelled, and it is the one that holds its partner up.
    { split: 'failed', failed: true },
  ])('start as one batch until the builder splits the $split one out', async ({ failed }) => {
    h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
    const projectId = h.project.id;
    h.state.write((w) => patchProject(w, projectId, { autoStart: true, autoStartPerDay: 5 }));
    const alpha = h.addTask('Alpha');
    const beta = h.addTask('Beta', { areas: ['ui'] });
    let woken = (): void => undefined;
    const answered = new Promise<void>((resolve) => {
      woken = resolve;
    });
    const lanePull = createLanePull({
      state: h.state,
      clock: systemClock,
      caps: { global: 4 },
      waits: { get: () => undefined },
      held: () => false,
      accounts: { pauseOf: () => null },
      ceiling: { reached: () => null, raise: () => undefined },
      notices: createAutoStartNotices({ state: h.state }),
      joiningProblem: (id) => h.starter.joiningProblem(id),
      copyUnfit: (project, task) => h.starter.copyUnfit(project, task),
      linearGate: { answer: () => StartGateAnswer.Clear },
      start: () => {
        throw new Error('neither task starts alone');
      },
      together: {
        judge: createJudge({
          state: h.state,
          clock: systemClock,
          fetch: openRouterReading([], 0.95).openRouter.fetch,
          readCredential: () => Promise.resolve({ kind: 'openrouter', key: 'router-key-0123' }),
          decisionModelIds: () => null,
          off: false,
          logger: silentLogger,
        }),
        start: (tasks) =>
          h.starter.startBatch(
            projectId,
            { title: 'Both', taskIds: tasks.map((t) => t.id) },
            { selfStarted: true, pulled: true },
          ),
        wake: () => {
          woken();
        },
      },
      logger: silentLogger,
    });
    const members = (batch: BatchDto): TaskId[] =>
      listWorkstreams(h.store.db, { batchId: batch.id }).map((run) => run.taskId);

    // The question is asked off the tick, so the first pass starts nothing.
    lanePull.run();
    expect(listBatches(h.store.db)).toEqual([]);
    await answered;
    lanePull.run();
    await h.jobs.idle();

    const shared = h.only(listBatches(h.store.db));
    expect(members(shared).sort()).toEqual([alpha.id, beta.id].sort());
    const call = () =>
      h.only(
        listJudgeCalls(h.store.db, 10).filter((c) => c.decision === JudgeDecision.ShipTogether),
      );
    expect(call()).toMatchObject({ answer: 'one_pull_request', outcome: JudgeOutcome.Acted });

    if (failed) {
      const runOf = (taskId: TaskId) =>
        h.only(
          listWorkstreams(h.store.db, { batchId: shared.id }).filter((r) => r.taskId === taskId),
        );
      h.settle(runOf(alpha.id).id, 'DONE');
      h.settle(runOf(beta.id).id, 'FAILED');
      h.state.write((w) => {
        flagFailedRun(w, runOf(beta.id), { body: 'The gate failed.' });
      });
      // A finished run has nothing left to start again.
      expect(shipTogetherOf(h.store.db, alpha.id)?.canSplit).toBe(false);
    }

    await splitShipTogether(
      {
        state: h.state,
        // The runner's write for a run with no live session.
        cancel: (id) => {
          h.state.write((w) => {
            cancelWorkstreamIn(w, id, null, 'cancelled by the builder');
          });
          return Promise.resolve();
        },
        startApart: (project, input, apart) => h.starter.startApart(project, input, apart),
        inbox: h.inbox,
        shipper: h.shipper,
      },
      beta.id,
    );
    await h.jobs.idle();

    expect(call().outcome).toBe(JudgeOutcome.Overridden);
    const own = h.only(listBatches(h.store.db).filter((b) => b.id !== shared.id));
    expect(members(own)).toEqual([beta.id]);
    expect(h.cards()).toEqual([]);
    // The shared batch no longer waits on the run the task left.
    if (failed)
      expect(batchMembers(h.store.db, shared.id).map((run) => run.taskId)).toEqual([alpha.id]);
  });
});
