import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ANSWERER_HEADER,
  Answerer,
  PlanImportPreview,
  PlanImportResult,
  ProjectDto,
  ShapeDto,
  ShapeViewDto,
  TaskDto,
  type ProjectId,
} from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { RunningDaemon } from '../src/daemon';
import { FakeAdapter } from '../src/sessions';
import { apiClient } from './api-client';
import { createTempRepo, tempDir } from './fixtures';
import { startDaemonWithProfiles } from './daemon-with-profiles';
import { bundleJson, P1_BODY } from './plan-bundle-fixture';
import { taskListOf } from './task-list';

let data: { path: string; cleanup(): void };
let repo: { path: string; cleanup(): void };
let effort: { path: string; cleanup(): void };
let daemon: RunningDaemon;
beforeEach(async () => {
  data = tempDir('plan import');
  repo = createTempRepo();
  effort = tempDir('plan effort');
  daemon = await startDaemonWithProfiles({
    sandbox: null,
    dataDir: data.path,
    port: 0,
    adapter: new FakeAdapter({}),
    logLevel: 'debug',
    caffeinate: () => null,
    watch: false,
    tickMs: 3_600_000,
  });
});
afterEach(async () => {
  await daemon.stop();
  effort.cleanup();
  repo.cleanup();
  data.cleanup();
});

const api = () => apiClient(daemon.url, daemon.token);

async function post(path: string, body: unknown) {
  const res = await fetch(`${daemon.url}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${daemon.token}`,
      [ANSWERER_HEADER]: Answerer.Builder,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: z.unknown().parse(await res.json()) };
}

async function seed(): Promise<ProjectId> {
  const project = await api().post('/projects', ProjectDto, {
    name: 'demo',
    repoPath: repo.path,
    gateCommand: 'true',
    workspaceMode: 'shared',
    areas: [
      { name: 'api', globs: ['src/api/**'] },
      { name: 'ui', globs: ['src/ui/**'] },
    ],
  });
  return project.id;
}

const LONG_TITLE =
  'Document pairing, from the first tailnet ping to a revoked device, for someone who has never set up a host';

/** Writes the fixture bundle into the effort folder, the plan's text in a file beside it. */
function writeBundle(projectId: ProjectId) {
  const json = bundleJson(projectId);
  // The loose task is named by a whole sentence, as a bundle made from plan text can be.
  const loose = json['tasks'] as { title: string; description?: string }[];
  for (const task of loose) Object.assign(task, { title: LONG_TITLE, description: 'In the docs.' });
  const docs = json['documents'] as { key: string; revisions: Record<string, unknown>[] }[];
  const p1 = docs.find((d) => d.key === 'p1')?.revisions[0];
  if (p1) {
    delete p1['body'];
    p1['bodyPath'] = 'docs/p1.md';
  }
  mkdirSync(join(effort.path, 'docs'), { recursive: true });
  writeFileSync(join(effort.path, 'docs', 'p1.md'), P1_BODY);
  const path = join(effort.path, 'bundle.json');
  writeFileSync(path, JSON.stringify(json));
  return path;
}

const shapesOf = (projectId: ProjectId) =>
  api().get(`/projects/${projectId}/shapes`, z.array(ShapeDto));

describe('POST /projects/:projectId/plans/import', () => {
  it('a dry run answers 200 and writes nothing', async () => {
    const projectId = await seed();
    const res = await post(`/projects/${projectId}/plans/import`, {
      bundlePath: writeBundle(projectId),
      dryRun: true,
    });
    expect(res.status).toBe(200);
    const preview = PlanImportPreview.parse(res.body);
    expect(preview).toMatchObject({ dryRun: true, shapeId: null, title: 'Remote host' });
    expect(preview.changes.documents).toEqual([
      { key: 'p1', added: [1] },
      { key: 's1', added: [1] },
    ]);
    expect(await shapesOf(projectId)).toEqual([]);
  });

  it('an import answers 201 and GET /shapes/:id shows the goal and its tasks', async () => {
    const projectId = await seed();
    const res = await post(`/projects/${projectId}/plans/import`, {
      bundlePath: writeBundle(projectId),
    });
    expect(res.status).toBe(201);
    const result = PlanImportResult.parse(res.body);
    expect(result.created).toBe(true);
    const view = await api().get(`/shapes/${result.shapeId}`, ShapeViewDto);
    expect(view.shape.importedAt).not.toBeNull();
    const goal = view.proposals.find((p) => p.key === 'g1');
    expect(goal?.kind).toBe('goal');
    expect(JSON.stringify(goal?.body)).toContain('Revoke a device');
    const rehearse = await post(`/shapes/${result.shapeId}/rehearse`, {});
    expect(rehearse).toMatchObject({
      status: 400,
      body: { message: 'This Plan was imported. Re-import to change it.' },
    });

    // A Board card is named by a headline; the whole sentence opens the description.
    await api().post(`/shapes/${result.shapeId}/convert`, z.unknown(), {
      proposalIds: view.proposals.map((p) => p.id),
    });
    const tasks = await api().get(`/projects/${projectId}/tasks`, taskListOf(projectId));
    const card = tasks.find((t) => t.title.startsWith('Document'));
    expect(card?.title).toBe(
      'Document pairing, from the first tailnet ping to a revoked device, for someone',
    );
    const whole = await api().get(`/tasks/${card?.id ?? ''}`, TaskDto);
    expect(whole.description).toBe(`${LONG_TITLE}\n\nIn the docs.`);
    // The same bundle again changes nothing: the Plan compares headline with headline.
    const again = await post(`/projects/${projectId}/plans/import`, {
      bundlePath: writeBundle(projectId),
    });
    expect(PlanImportResult.parse(again.body).changes.proposals).toMatchObject({
      replaced: [],
      changeTasks: [],
    });
  });
});
