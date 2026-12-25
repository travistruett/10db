import {
  Answerer,
  BatchId,
  DaemonEvent,
  EventType,
  ProjectDto,
  TaskDto,
  TaskStatus,
  WorkstreamDto,
  WorkstreamState,
  WorkstreamSummaryDto,
  type WorkstreamId,
  type WorkstreamState as State,
  ANSWERER_HEADER,
  type ProjectId,
  BuilderOwns,
  Urgency,
} from '@10db/contracts';
import {
  getWorkstreamRow,
  insertBatch,
  pageActivity,
  transitionBatch,
  transitionWorkstream,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { RunningDaemon } from '../src/daemon';
import {
  BY_ANSWER,
  CardTier,
  decidedByBuilder,
  flagCard,
  flagFailedRun,
  openFailedCardFor,
  withdrawCard,
} from '../src/inbox';
import { shipFailureFoldKey } from '../src/delivery';
import { FakeAdapter } from '../src/sessions';
import { apiClient } from './api-client';
import { taskListOf } from './task-list';
import { createTempRepo, tempDir } from './fixtures';
import { startDaemonWithProfiles } from './daemon-with-profiles';

let data: { path: string; cleanup(): void };
let repo: { path: string; cleanup(): void };
let daemon: RunningDaemon;
beforeEach(async () => {
  data = tempDir('task close');
  repo = createTempRepo();
  daemon = await startDaemonWithProfiles({
    sandbox: null,
    dataDir: data.path,
    port: 0,
    adapter: new FakeAdapter({}),
    logLevel: 'debug',
    caffeinate: () => null,
    watch: false,
    // A tick long enough that a started task stays where the test left it.
    tickMs: 3_600_000,
  });
});
afterEach(async () => {
  await daemon.stop();
  repo.cleanup();
  data.cleanup();
});

const api = () => apiClient(daemon.url, daemon.token);

async function send(path: string) {
  const res = await fetch(`${daemon.url}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${daemon.token}`,
      [ANSWERER_HEADER]: Answerer.Builder,
      'content-type': 'application/json',
    },
    body: '{}',
  });
  return { status: res.status, body: z.unknown().parse(await res.json()) };
}

async function rawGet(path: string): Promise<unknown> {
  const res = await fetch(`${daemon.url}${path}`, {
    headers: { Authorization: `Bearer ${daemon.token}`, [ANSWERER_HEADER]: Answerer.Builder },
  });
  return z.unknown().parse(await res.json());
}

async function seedProject() {
  return api().post('/projects', ProjectDto, {
    name: 'demo',
    repoPath: repo.path,
    gateCommand: 'true',
    workspaceMode: 'shared',
    areas: [{ name: 'src', globs: ['src/**'] }],
  });
}

async function seedTask(projectId: string, title: string) {
  return api().post(`/projects/${projectId}/tasks`, TaskDto, {
    title,
    acceptanceCriteria: ['x'],
    areas: ['src'],
    dependsOn: [],
  });
}

/** Starts the task, then walks its workstream to `to` the way the runner would. */
async function startAndMove(taskId: string, to: readonly State[]) {
  const started = await api().post(`/tasks/${taskId}/start`, WorkstreamDto);
  // The scheduler takes a queued run to STARTING on its own; the walk begins from there.
  await expect
    .poll(async () => WorkstreamDto.parse(await rawGet(`/workstreams/${started.id}`)).state, {
      timeout: 10_000,
    })
    .toBe(WorkstreamState.Starting);
  for (const next of to)
    daemon.state.write((ctx) => transitionWorkstream(ctx, started.id, { to: next, fence: null }));
  return started.id satisfies WorkstreamId;
}

/** A started workstream already sits in STARTING. */
const FAILED_PATH = [WorkstreamState.Running, WorkstreamState.Failed];

const tasksOf = (projectId: string) =>
  api().get(`/projects/${projectId}/tasks`, taskListOf(projectId));
const eventsAfter = (seq: number) =>
  api().get(`/events?after=${String(seq)}`, z.array(DaemonEvent));

describe('POST /tasks/:id/close', () => {
  it('closes a task whose run failed: off the Board, its run only in history, one task.changed', async () => {
    const project = await seedProject();
    const keep = await seedTask(project.id, 'keep');
    const stale = await seedTask(project.id, 'stale');
    const wsId = await startAndMove(stale.id, FAILED_PATH);
    const head = await api().get('/events/head', z.object({ seq: z.number() }));

    const res = await send(`/tasks/${stale.id}/close`);

    expect(res.status).toBe(200);
    expect(TaskDto.parse(res.body)).toMatchObject({ id: stale.id, status: TaskStatus.Cancelled });
    expect((await tasksOf(project.id)).map((t) => t.id)).toEqual([keep.id]);
    // Factory shows no run of a closed task, so the run list sends it only for all of history.
    const listed = await api().get('/workstreams?active=false', z.array(WorkstreamSummaryDto));
    expect(listed).toEqual([]);
    const history = await api().get(
      '/workstreams?active=false&history=all',
      z.array(WorkstreamSummaryDto),
    );
    expect(history.map((w) => [w.id, w.state])).toEqual([[wsId, WorkstreamState.Failed]]);
    // The list carries no step rows; the run's own read does.
    const rows = z
      .array(z.record(z.string(), z.unknown()))
      .parse(await rawGet('/workstreams?active=false&history=all'));
    expect(rows.every((row) => !('steps' in row))).toBe(true);
    expect(WorkstreamDto.parse(await rawGet(`/workstreams/${wsId}`)).steps.length).toBeGreaterThan(
      0,
    );
    const changed = (await eventsAfter(head.seq)).filter((e) => e.entityId === stale.id);
    expect(changed).toEqual([
      expect.objectContaining({
        type: EventType.TaskChanged,
        entityType: 'task',
        data: { status: 'cancelled' },
      }),
    ]);
  });

  it('keeps a closed task from being retried or started', async () => {
    const project = await seedProject();
    const stale = await seedTask(project.id, 'stale');
    const wsId = await startAndMove(stale.id, FAILED_PATH);
    await send(`/tasks/${stale.id}/close`);
    expect((await send(`/workstreams/${wsId}/retry`)).status).toBe(409);
    expect((await send(`/tasks/${stale.id}/start`)).status).toBe(409);
  });
});

describe('a failure still waiting for 10db, settled without answering its card', () => {
  const as = (path: string, answerer: Answerer) =>
    fetch(`${daemon.url}${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${daemon.token}`,
        'content-type': 'application/json',
        [ANSWERER_HEADER]: answerer,
      },
      body: '{}',
    }).then((res) => res.status);
  /** A retry starts a run that holds the project's lane; cancelling it frees the lane for the next failure. */
  const retryAs = async (wsId: WorkstreamId, answerer: Answerer) => {
    const res = await fetch(`${daemon.url}/workstreams/${wsId}/retry`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${daemon.token}`,
        'content-type': 'application/json',
        [ANSWERER_HEADER]: answerer,
      },
      body: '{}',
    });
    const run = WorkstreamDto.parse(await res.json());
    await send(`/workstreams/${run.id}/cancel`);
    await expect
      .poll(async () => WorkstreamDto.parse(await rawGet(`/workstreams/${run.id}`)).state, {
        timeout: 10_000,
      })
      .toBe(WorkstreamState.Cancelled);
    return res.status;
  };
  const told = (projectId: ProjectId) =>
    pageActivity(daemon.state.db, { project: projectId, pageSize: 50 }).rows.filter((row) =>
      / (retried the run|closed the task|abandoned the batch): /.test(row.line),
    );
  const failed = async (projectId: ProjectId, title: string, twice = false) => {
    const task = await seedTask(projectId, title);
    const wsId = await startAndMove(task.id, FAILED_PATH);
    const flag = () => {
      daemon.state.write((ctx) => {
        // A failure with an answer: one with none is a status, which never waits for 10db.
        flagFailedRun(ctx, getWorkstreamRow(ctx.tx, wsId), {
          body: 'It failed.',
          options: [{ label: 'Retry', description: 'Runs this task again' }],
        });
      });
    };
    flag();
    if (twice) {
      daemon.state.write((ctx) => {
        const card = openFailedCardFor(ctx.tx, getWorkstreamRow(ctx.tx, wsId));
        if (card !== undefined) withdrawCard(ctx, card.id);
      });
      flag();
    }
    return { task, wsId };
  };
  const shipFailed = (projectId: ProjectId) =>
    daemon.state.write((ctx) => {
      const batch = insertBatch(ctx, {
        projectId,
        title: 'B',
        baseBranch: 'main',
      });
      transitionBatch(ctx, batch.id, { to: 'OPEN', patch: { branch: 'tendb/waiting' } });
      transitionBatch(ctx, batch.id, { to: 'SHIPPING' });
      transitionBatch(ctx, batch.id, { to: 'FAILED' });
      flagCard(ctx, {
        projectId: batch.projectId,
        tier: CardTier.Ask,
        urgency: Urgency.High,
        closesWhen: BY_ANSWER,
        decision: decidedByBuilder(BuilderOwns.YourHands),
        workstreamId: null,
        title: 'B did not ship',
        body: 'It did not.',
        foldKey: shipFailureFoldKey(batch.id),
        waits: true,
        brief: { happened: 'a', yours: 'b', did: ['c'], ifLeft: 'd' },
      });
      return batch.id;
    });

  // Value: protects=the builder reads in Activity what an agent did to a failure they were never shown;
  // fails_when=a retry, close or abandon by an agent leaves no notice, or a builder's or late one posts one;
  // why_new=core: what reaches the builder; no_claim=the notice's wording.
  it('tells the builder once of an agent that retries, closes or abandons, and never of the builder or a card past its wait', async () => {
    const project = await seedProject();
    const batch = shipFailed(project.id);
    expect(await as(`/batches/${batch}/abandon`, Answerer.Agent)).toBe(200);
    const closed = await failed(project.id, 'closed');
    expect(await as(`/tasks/${closed.task.id}/close`, Answerer.Agent)).toBe(200);
    const builder = await failed(project.id, 'builder');
    expect(await retryAs(builder.wsId, Answerer.Builder)).toBe(200);
    expect(told(project.id)).toHaveLength(2);
    const retried = await failed(project.id, 'retried');
    expect(await retryAs(retried.wsId, Answerer.Agent)).toBe(200);
    expect(
      told(project.id)
        .map((row) => row.line.split(': ')[0])
        .sort(),
    ).toEqual([
      'An agent abandoned the batch',
      'An agent closed the task',
      'An agent retried the run',
    ]);

    // A card past its wait was the builder's already, and an unknown batch still answers 404.
    // A second failure inside a day is the builder's at once.
    const late = await failed(project.id, 'late', true);
    expect(await retryAs(late.wsId, Answerer.Agent)).toBe(200);
    expect(told(project.id)).toHaveLength(3);
    expect(
      await as(
        `/batches/${BatchId.parse('bat_01900000-0000-7000-8000-000000000000')}/abandon`,
        Answerer.Agent,
      ),
    ).toBe(404);
  });
});
