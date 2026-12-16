import { ConflictError } from '@10db/contracts';
import {
  createTestStore,
  getProject,
  latestEventSeq,
  listEventsAfter,
  patchProject,
  seedProject,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTempRepo, type TempDir } from '../../test/fixtures';
import { createGit } from '../git';
import { readWorkbenchSetupSource, requireWorkbenchRevision } from './workbench-revision';

let close = (): void => undefined;
let repo: TempDir;

beforeEach(() => {
  repo = createTempRepo();
});

afterEach(() => {
  close();
  repo.cleanup();
});

describe('a Workbench setup proposal revision', () => {
  it('refuses Apply when another client changed a proposed setting', async () => {
    const test = createTestStore();
    close = test.close;
    const project = seedProject(test.store, { repoPath: repo.path, appStartCommand: null });
    const source = await readWorkbenchSetupSource(test.store.db, createGit(), project.id);

    const latest = latestEventSeq(test.store.db);
    test.store.write((ctx) => {
      patchProject(ctx, project.id, { name: 'Renamed' });
      requireWorkbenchRevision(ctx, project.id, source, source.revision);
      patchProject(ctx, project.id, { appStartCommand: 'make my-other-start' });
    });
    const edits = listEventsAfter(test.store.db, latest, 10).filter(
      (event) => event.type === 'project.changed',
    );
    expect(edits.map((event) => event.data['workbench'])).toEqual([false, true]);

    expect(() =>
      test.store.write((ctx) => {
        requireWorkbenchRevision(ctx, project.id, source, source.revision);
        patchProject(ctx, project.id, { appStartCommand: 'make up' });
      }),
    ).toThrow(ConflictError);
    expect(getProject(test.store.db, project.id).appStartCommand).toBe('make my-other-start');
  });
});
