import type { ProjectId } from '@10db/contracts';
import { getProject } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { refreshProjectFile } from './refresh';

let h: DeliveryHarness;

beforeEach(() => {
  h = createDeliveryHarness();
});
afterEach(() => {
  h.close();
});

const refresh = () =>
  refreshProjectFile({ state: h.state, git: h.git, logger: h.ctx.logger }, h.project.id);
const project = () => getProject(h.store.db, h.project.id);

describe("reading a project's 10db.json", () => {
  it("uses the file only once origin's base branch has it, never a commit only the folder's branch has", async () => {
    // A lane commits on the folder's own branch: what it names there is never run.
    h.commit(
      '10db.json',
      JSON.stringify({ actions: { app: { name: 'Leak', command: 'docker run leak' } } }),
    );

    expect(await refresh()).toBe(true);
    expect(project().repoFile).toBeUndefined();
    expect(project().appStartCommand).toBe(h.project.appStartCommand);

    h.git$('push', '-q', 'origin', 'main');

    expect(await refresh()).toBe(false);
    expect(project().repoFile?.actions.app?.command).toBe('docker run leak');
    expect(project().appStartCommand).toBe('docker run leak');
  });

  it('asks for a recheck when the base branch moves on origin, never for the first commit seen', async () => {
    const rechecked: string[] = [];
    const seen = new Map<ProjectId, string | null>();
    const again = () =>
      refreshProjectFile(
        {
          state: h.state,
          git: h.git,
          logger: h.ctx.logger,
          seen,
          recheck: (id) => rechecked.push(id),
        },
        h.project.id,
      );

    await again();
    expect(rechecked).toEqual([]);

    h.commit('notes.txt', 'a change that is no 10db.json');
    h.git$('push', '-q', 'origin', 'main');
    await again();
    expect(rechecked).toEqual([h.project.id]);

    await again();
    expect(rechecked).toEqual([h.project.id]);
  });
});
