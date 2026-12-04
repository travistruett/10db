import {
  AccountCreatedDto,
  AccountDto,
  BatchDto,
  DecisionStatsListDto,
  JudgeDecision,
  JudgeStatusDto,
  KindDto,
  ProjectDto,
  TaskDto,
  WorkstreamDto,
} from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { RunningDaemon } from '../src/daemon';
import { FakeAdapter } from '../src/sessions';
import { apiClient } from './api-client';
import { taskListOf } from './task-list';
import { noulAnswer } from './fake-noul-answers';
import { createMemoryKeychain, createTempRepo, tempDir, waitForAsync } from './fixtures';
import { startDaemonWithProfiles } from './daemon-with-profiles';

let data: { path: string; cleanup(): void };
let repo: { path: string; cleanup(): void };
let daemon: RunningDaemon | null;
let keychain: ReturnType<typeof createMemoryKeychain>;
/** Each question OpenRouter was asked, held until a test lets it answer. */
let held: { readonly rigor: boolean; answer(): void }[];
/** Once set, a question is answered as it arrives: at most four are asked at once, so the rest follow. */
let answering: boolean;
/** While true, a question is the test decision a switch of decisions' account asks. */
let testDecision = false;
const answerAll = (): void => {
  answering = true;
  for (const call of held) call.answer();
};

beforeEach(() => {
  data = tempDir('task sizing');
  repo = createTempRepo();
  daemon = null;
  held = [];
  answering = false;
});
afterEach(async () => {
  answerAll();
  await daemon?.stop();
  repo.cleanup();
  data.cleanup();
});

/** A daemon whose judge is a fake OpenRouter that holds every question; a start waits `sizingWaitMs`. */
function launch(sizingWaitMs: number, keychain: ReturnType<typeof createMemoryKeychain>) {
  return startDaemonWithProfiles({
    sandbox: null,
    dataDir: data.path,
    port: 0,
    adapter: new FakeAdapter({}),
    logLevel: 'warn',
    caffeinate: () => null,
    watch: false,
    caps: { global: 0 },
    tickMs: 3_600_000,
    keychain,
    sizingWaitMs,
    fetch: (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const nouls = noulAnswer(url, init?.body);
      if (nouls !== null) return Promise.resolve(nouls);
      return new Promise<Response>((resolve, reject) => {
        // Like fetch, a question ends with the signal that was passed.
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'));
        });
        const rigor = typeof init?.body === 'string' && init.body.includes('"careful"');
        const call = {
          rigor,
          answer: () => {
            const choice = testDecision ? 'review' : rigor ? 'critical' : 'no';
            resolve(
              Response.json({
                model: 'typesafe/jev-1.13',
                answers: {
                  decision: {
                    type: 'choice',
                    choice,
                    confidence: 0.95,
                    probabilities: { [choice]: 0.95 },
                  },
                },
                usage: { input_tokens: 10, output_tokens: 2, cost: 0 },
              }),
            );
          },
        };
        held.push(call);
        if (answering) call.answer();
      });
    },
  });
}

async function start(sizingWaitMs: number, extra: Record<string, unknown> = {}) {
  keychain = createMemoryKeychain();
  daemon = await launch(sizingWaitMs, keychain);
  const api = apiClient(daemon.url, daemon.token);
  const { account } = await api.post('/accounts', AccountCreatedDto, {
    kind: 'openrouter',
    label: 'OpenRouter',
  });
  await api.put(`/accounts/${account.id}/secret`, AccountDto, {
    secret: 'a-fake-key-for-the-test',
  });
  // Switching decisions to the account asks it a test decision first; it is answered, then forgotten.
  answering = true;
  testDecision = true;
  await api.patch('/judge', JudgeStatusDto, { accountId: account.id });
  answering = false;
  testDecision = false;
  held.length = 0;
  const created = await api.post('/projects', ProjectDto, {
    name: 'demo',
    repoPath: repo.path,
    gateCommand: 'true',
    workspaceMode: 'shared',
    areas: [{ name: 'src', globs: ['src/**'] }],
    ...extra,
  });
  const project = created;
  const task = await api.post(`/projects/${project.id}/tasks`, TaskDto, {
    title: 'Sized',
    acceptanceCriteria: ['x'],
    areas: ['src'],
  });
  // One question for the rigor and one per kind, at most four in flight: the first four are held.
  expect((await api.get('/kinds', z.array(KindDto))).length).toBeGreaterThan(3);
  await waitForAsync(() => Promise.resolve(held.length === 4));
  return { api, project, task };
}

const taskOf = async (api: ReturnType<typeof apiClient>, projectId: string, id: string) =>
  (await api.get(`/projects/${projectId}/tasks`, taskListOf(projectId))).find((t) => t.id === id);

// The list leaves out who sized a task; its own read has it.
const wholeTask = (api: ReturnType<typeof apiClient>, id: string) =>
  api.get(`/tasks/${id}`, TaskDto);

describe('a shutdown that cuts sizing calls off', () => {
  it('counts each applied answer as one acted call once the next start has asked again', async () => {
    const { api } = await start(30_000);
    // Four questions are in flight: the rigor and three kinds. They answer; the rest still wait their turn.
    for (const call of held.splice(0)) call.answer();
    const rigorStats = async (client: typeof api) =>
      (await client.get('/judge/decisions', DecisionStatsListDto)).decisions.find(
        (d) => d.decision === JudgeDecision.TaskRigor,
      );
    await waitForAsync(async () => (await rigorStats(api))?.calls === 1);
    await daemon?.stop();

    // The next start asks again, and its answers are applied.
    answering = true;
    daemon = await launch(30_000, keychain);
    const again = apiClient(daemon.url, daemon.token);
    await waitForAsync(async () => (await rigorStats(again))?.acted === 1);

    expect(await rigorStats(again)).toMatchObject({ calls: 2, acted: 1, stopped: 1 });
  });
});

describe('POST /tasks/:id/start while the judge is sizing', () => {
  it('waits for the answer, then starts on the sized task', async () => {
    const { api, project, task } = await start(30_000);
    const starting = api.post(`/tasks/${task.id}/start`, WorkstreamDto);
    // The start is parked on the sizing: nothing has answered, so nothing has started.
    expect(await taskOf(api, project.id, task.id)).toMatchObject({ workstreamId: null });
    answerAll();
    const run = await starting;
    expect(await wholeTask(api, task.id)).toMatchObject({
      workstreamId: run.id,
      rigor: 'critical',
      rigorSource: 'judge',
    });
  });

  it('a batch start waits for the sizing too, then starts the sized tasks', async () => {
    const { api, project, task } = await start(30_000, {
      delivery: 'pull_request',
      prTitlePrefix: 'feat(app)',
    });
    const starting = api.post(`/projects/${project.id}/batches`, z.array(BatchDto), {
      title: 'Sized',
      taskIds: [task.id],
    });
    expect(await taskOf(api, project.id, task.id)).toMatchObject({ workstreamId: null });
    answerAll();
    expect(await starting).toHaveLength(1);
    expect(await wholeTask(api, task.id)).toMatchObject({
      rigor: 'critical',
      rigorSource: 'judge',
    });
    expect((await taskOf(api, project.id, task.id))?.workstreamId).not.toBeNull();
  });
});
