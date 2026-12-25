import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PlanImportResult, ProjectDto, type ProjectId } from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tempDir } from './fixtures';
import { bundleJson } from './plan-bundle-fixture';
import { useApiDaemon } from './api-daemon';

let out: { path: string; cleanup(): void };
beforeEach(() => {
  out = tempDir('plan export out');
});
// Registered before the daemon's hooks, so it runs after the daemon has stopped.
afterEach(() => {
  out.cleanup();
});

const app = useApiDaemon('plan export');
const { api, send: post } = app;

async function importedPlan() {
  const project = await api().post('/projects', ProjectDto, {
    name: 'demo',
    repoPath: app.repo.path,
    gateCommand: 'true',
    workspaceMode: 'shared',
    areas: [
      { name: 'api', globs: ['src/api/**'] },
      { name: 'ui', globs: ['src/ui/**'] },
    ],
  });
  const projectId: ProjectId = project.id;
  const res = await post(`/projects/${projectId}/plans/import`, { bundle: bundleJson(projectId) });
  return PlanImportResult.parse(res.body).shapeId;
}

describe('POST /shapes/:shapeId/export', () => {
  it('an export removes the temp files an interrupted one left, and no other', async () => {
    const shapeId = await importedPlan();
    const dir = join(out.path, 'interrupted');
    const left = (name: string): string => {
      const path = join(dir, `${name}.${randomUUID()}.tmp`);
      writeFileSync(path, 'half');
      return path;
    };
    // Stopped while writing the marker, the first file: the folder holds no marker yet.
    mkdirSync(dir);
    const marker = left('.10db-plan-export');
    expect((await post(`/shapes/${shapeId}/export`, { dir })).status).toBe(200);
    expect(existsSync(marker)).toBe(false);

    const own = [left('README.md'), left(join('documents', 'p1.md'))];
    const builders = join(dir, 'notes.tmp');
    writeFileSync(builders, 'mine');
    expect((await post(`/shapes/${shapeId}/export`, { dir })).status).toBe(200);
    expect(own.filter((path) => existsSync(path))).toEqual([]);
    expect(readFileSync(builders, 'utf8')).toBe('mine');
  });

  it('a checkout answers 400 and writes nothing', async () => {
    const shapeId = await importedPlan();
    const dir = join(app.repo.path, 'plans');
    const res = await post(`/shapes/${shapeId}/export`, { dir });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toMatch(/registered checkout|git work tree/);
    expect(existsSync(dir)).toBe(false);
  });
});
