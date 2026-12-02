import { ClaimKind, WorkstreamState } from '@10db/contracts';
import {
  acquireClaims,
  createTestStore,
  insertTask,
  insertWorkstream,
  seedProject,
  transitionWorkstream,
} from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { createEventBus, createStateStore } from '../events';
import { folderOwners } from './folder-owners';

let handle: ReturnType<typeof createTestStore> | undefined;
afterEach(() => {
  handle?.close();
  handle = undefined;
});

describe('folderOwners', () => {
  it('gives a path to the run holding its owning claim: the first area, and every hazard of a split owner', () => {
    handle = createTestStore();
    const { store } = handle;
    const project = seedProject(store, {
      areas: [
        { name: 'src', globs: ['src/**'] },
        { name: 'home', globs: ['src/home/**'] },
      ],
      hazards: [
        { name: 'one', globs: ['gen/**'], commands: [] },
        { name: 'two', globs: ['gen/two/**'], commands: [] },
      ],
    });
    const state = createStateStore(store, createEventBus());
    const run = (title: string, claims: { kind: ClaimKind; name: string }[]) =>
      state.write((ctx) => {
        const task = insertTask(ctx, project.id, {
          title,
          acceptanceCriteria: ['it works'],
          areas: ['src'],
        });
        const ws = insertWorkstream(ctx, task.id, {
          first: { model: 'claude-sonnet-5-5', effort: 'medium' },
        });
        const got = acquireClaims(ctx, {
          projectId: project.id,
          workstreamId: ws.id,
          requests: claims,
          leaseExpiresAt: '2999-01-01T00:00:00.000Z',
        });
        if (!got.ok) throw new Error(`claim conflict on ${got.conflict.name}`);
        for (const to of [WorkstreamState.Starting, WorkstreamState.Running])
          transitionWorkstream(ctx, ws.id, { to, fence: null });
        return ws.id;
      });
    const src = run('Src', [
      { kind: ClaimKind.Area, name: 'src' },
      { kind: ClaimKind.Hazard, name: 'one' },
    ]);
    run('Home', [
      { kind: ClaimKind.Area, name: 'home' },
      { kind: ClaimKind.Hazard, name: 'two' },
    ]);

    const owners = folderOwners(store.db, project.id, [
      'src/home/page.ts',
      'src/a.ts',
      'gen/two/x.ts',
      'gen/y.ts',
      'README.md',
    ]);
    expect(Object.fromEntries(owners)).toEqual({
      'src/home/page.ts': src,
      'src/a.ts': src,
      'gen/two/x.ts': null,
      'gen/y.ts': src,
      'README.md': null,
    });
  });
});
