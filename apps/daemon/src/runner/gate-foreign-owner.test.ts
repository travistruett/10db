import { WorkstreamState } from '@10db/contracts';
import {
  acquireClaims,
  claimRequestsForTask,
  createTestStore,
  getProject,
  getWorkstreamRow,
  insertTask,
  insertWorkstream,
  seedProject,
  transitionWorkstream,
} from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { createEventBus, createStateStore } from '../events';
import { foreignOwner } from './gate-foreign-owner';

let handle: ReturnType<typeof createTestStore> | undefined;
afterEach(() => {
  handle?.close();
  handle = undefined;
});

describe('foreignOwner', () => {
  it('names only a run that can still write and claims a held file, so two held gates never wait on each other', () => {
    handle = createTestStore();
    const { store } = handle;
    const projectId = seedProject(store, {
      areas: [
        { name: 'api', globs: ['src/api/**'] },
        { name: 'ui', globs: ['src/ui/**'] },
        { name: 'web', globs: ['src/web/**'] },
        { name: 'docs', globs: ['src/docs/**'] },
      ],
    }).id;
    const state = createStateStore(store, createEventBus());
    const run = (title: string, area: string, path: readonly WorkstreamState[]) =>
      state.write((ctx) => {
        const task = insertTask(ctx, projectId, {
          title,
          acceptanceCriteria: ['it works'],
          areas: [area],
        });
        const ws = insertWorkstream(ctx, task.id, {
          first: { model: 'claude-sonnet-5-5', effort: 'medium' },
        });
        const claims = acquireClaims(ctx, {
          projectId,
          workstreamId: ws.id,
          requests: claimRequestsForTask(task, getProject(ctx.tx, projectId)),
          leaseExpiresAt: '2999-01-01T00:00:00.000Z',
        });
        if (!claims.ok) throw new Error(`claim conflict on ${claims.conflict.name}`);
        for (const to of path) transitionWorkstream(ctx, ws.id, { to, fence: null });
        return getWorkstreamRow(ctx.tx, ws.id);
      });
    const verifying = [
      WorkstreamState.Starting,
      WorkstreamState.Running,
      WorkstreamState.Verifying,
    ];
    const alpha = run('Alpha', 'ui', verifying);
    const gamma = run('Gamma', 'api', verifying);
    const beta = run('Beta', 'web', [WorkstreamState.Starting, WorkstreamState.Running]);
    run('Delta', 'docs', []);

    const rows: [string, typeof alpha, string[], string | null][] = [
      ['dirt nobody claims, held by Alpha', alpha, ['README.md'], null],
      ['dirt nobody claims, held by Gamma', gamma, ['README.md'], null],
      ['dirt in a verifying run’s claim', gamma, ['src/ui/x.py'], null],
      ['dirt in a queued run’s claim', alpha, ['src/docs/z.md'], null],
      ['dirt in a running run’s claim', alpha, ['src/web/y.py'], 'Beta'],
      ['the held run’s own claim', beta, ['src/web/y.py'], null],
    ];
    for (const [name, held, paths, owner] of rows)
      expect.soft(foreignOwner(store.db, held, paths)?.title ?? null, name).toBe(owner);
  });
});
