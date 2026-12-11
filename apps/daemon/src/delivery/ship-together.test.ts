import { JudgeDecision, JudgeOutcome, type BatchDto, type TaskId } from '@10db/contracts';
import { listBatches, listJudgeCalls, listWorkstreams, patchProject } from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { systemClock } from '../clock';
import { createAutoStartNotices } from '../inbox';
import { createJudge } from '../judge';
import { silentLogger } from '../log';
import { createLanePull } from '../scheduler';
import { splitShipTogether } from './ship-together';

let h: DeliveryHarness;
afterEach(() => {
  h.close();
});

/** A fake OpenRouter that answers every yes/no question with `yes`. */
const openRouterSaying =
  (yes: number): typeof fetch =>
  (_input, init) => {
    const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as {
      questions?: Record<string, unknown>;
    };
    return Promise.resolve(
      Response.json({
        model: 'typesafe/jev-1.13-20260917',
        answers: Object.fromEntries(
          Object.keys(body.questions ?? {}).map((id) => [id, { type: 'noul', noul: yes }]),
        ),
        usage: { input_tokens: 10, output_tokens: 2, cost: 0 },
      }),
    );
  };

describe('two Ready tasks the judge says ship together', () => {
  it('start as one batch, with the call logged, until the builder splits them', async () => {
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
      start: () => {
        throw new Error('neither task starts alone');
      },
      together: {
        judge: createJudge({
          state: h.state,
          clock: systemClock,
          fetch: openRouterSaying(0.95),
          readCredential: () => Promise.resolve({ kind: 'openrouter', key: 'test-key-0123456789' }),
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

    await splitShipTogether(
      {
        state: h.state,
        cancel: (id) => {
          h.settle(id, 'CANCELLED');
          return Promise.resolve();
        },
        startApart: (project, input, apart) => h.starter.startApart(project, input, apart),
      },
      beta.id,
    );
    await h.jobs.idle();

    expect(call().outcome).toBe(JudgeOutcome.Overridden);
    const own = h.only(listBatches(h.store.db).filter((b) => b.id !== shared.id));
    expect(members(own)).toEqual([beta.id]);
  });
});
