import {
  AccountCreatedDto,
  AccountDto,
  BatchDto,
  DecisionStatsListDto,
  JudgeCallsPageDto,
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
/** Each sizing question OpenRouter was asked, held until a test lets it answer. */
let held: { answer(): void }[];
/** Once set, a question is answered as it arrives: at most four are asked at once, so the rest follow. */
let answering: boolean;
/** While true, a question is the test decision a switch of decisions' account asks. */
let testDecision = false;
/** Whether the model answers every kind in one call; a model that can't refuses yes/no questions. */
let severalAtOnce: boolean;
/** The one kind the fake judge says the task touches, however it is asked. */
const TOUCHED = 'security';
const KINDS_QUESTION = 'Does this task touch';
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
  severalAtOnce = true;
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
      const body = typeof init?.body === 'string' ? init.body : '';
      const asksKinds = body.includes(KINDS_QUESTION);
      const nouls = noulAnswer(url, init?.body);
      // Other decisions' yes/no questions are answered at once; sizing's are held below.
      if (nouls !== null && !asksKinds) return Promise.resolve(nouls);
      return new Promise<Response>((resolve, reject) => {
        // Like fetch, a question ends with the signal that was passed.
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'));
        });
        const call = {
          answer: () => {
            resolve(nouls === null ? choiceAnswer(body) : kindsAnswer(body));
          },
        };
        held.push(call);
        if (answering) call.answer();
      });
    },
  });
}

const reply = (answers: Record<string, unknown>) =>
  Response.json({
    model: 'typesafe/jev-1.13',
    answers,
    usage: { input_tokens: 10, output_tokens: 2, cost: 0 },
  });

function choiceAnswer(body: string): Response {
  const kind = body.includes(`(${TOUCHED}) work?`) ? 'yes' : 'no';
  const choice = testDecision ? 'review' : body.includes('"careful"') ? 'critical' : kind;
  return reply({
    decision: { type: 'choice', choice, confidence: 0.95, probabilities: { [choice]: 0.95 } },
  });
}

function kindsAnswer(body: string): Response {
  if (!severalAtOnce)
    return Response.json({ error: { message: 'no yes/no questions' } }, { status: 400 });
  const { questions } = z
    .object({ questions: z.record(z.string(), z.unknown()) })
    .parse(JSON.parse(body));
  return reply(
    Object.fromEntries(
      Object.keys(questions).map((key) => [
        key,
        { type: 'noul', noul: key === TOUCHED ? 0.95 : 0.05 },
      ]),
    ),
  );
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
  // One question for the rigor, one for the pictures and one for every kind together.
  await waitForAsync(() => Promise.resolve(held.length === 3));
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
    // The rigor and the pictures answer; the kinds are still being asked.
    for (const call of held.splice(0, 2)) call.answer();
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

describe("a new task's kinds", () => {
  it.each([
    { model: 'that answers several labels', several: true },
    { model: "that can't", several: false },
  ])('are judged by a model $model', async ({ several }) => {
    severalAtOnce = several;
    const { api, task } = await start(30_000);
    answerAll();
    await waitForAsync(async () => (await wholeTask(api, task.id)).rigorSource === 'judge');

    const sized = await wholeTask(api, task.id);
    expect(sized.kinds).toEqual([{ key: TOUCHED, source: 'judge' }]);
    const calls = async () =>
      (
        await api.get(
          `/judge/calls/page?decision=${JudgeDecision.TaskKinds}&limit=100`,
          JudgeCallsPageDto,
        )
      ).calls;
    const kinds = await api.get('/kinds', z.array(KindDto));
    // One call for them all; or the one the model refused, then one a kind.
    expect(await calls()).toHaveLength(several ? 1 : 1 + kinds.length);

    // An agent adds a kind the judge said no to: the task keeps it as the agent's, and nothing overrules the judge.
    const [agents, builders] = kinds.filter((kind) => kind.key !== TOUCHED).map(({ key }) => key);
    const overridden = async () => (await calls()).filter((c) => c.outcome === 'overridden').length;
    const byAgent = await fetch(`${daemon?.url ?? ''}/tasks/${task.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${daemon?.token ?? ''}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ kinds: [...sized.kinds, { key: agents, source: 'builder' }] }),
    });
    const added = TaskDto.parse(await byAgent.json()).kinds;
    expect(added).toEqual([...sized.kinds, { key: agents, source: 'agent' }]);
    expect(await overridden()).toBe(0);
    // The builder adds another: the call that said no to it is marked overridden.
    await api.patch(`/tasks/${task.id}`, TaskDto, {
      kinds: [...added, { key: builders, source: 'builder' }],
    });
    expect(await overridden()).toBe(1);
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
