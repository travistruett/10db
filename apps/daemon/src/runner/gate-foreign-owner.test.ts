import { WorkstreamState, type NextAction, type WorkstreamId } from '@10db/contracts';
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
  type WorkstreamRow,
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
  it('names only a run that can still settle a held file, so two held gates never wait on each other', () => {
    handle = createTestStore();
    const { store } = handle;
    const projectId = seedProject(store, {
      areas: ['api', 'ui', 'web', 'docs', 'ops', 'cli'].map((name) => ({
        name,
        globs: [`src/${name}/**`],
      })),
    }).id;
    const state = createStateStore(store, createEventBus());
    const run = (
      title: string,
      areas: string[],
      path: readonly WorkstreamState[],
      options: { readonly claimed?: string[]; readonly next?: NextAction } = {},
    ) =>
      state.write((ctx) => {
        const task = insertTask(ctx, projectId, {
          title,
          acceptanceCriteria: ['it works'],
          areas,
        });
        const ws = insertWorkstream(ctx, task.id, {
          first: { model: 'claude-sonnet-5-5', effort: 'medium' },
        });
        const claims = acquireClaims(ctx, {
          projectId,
          workstreamId: ws.id,
          requests: claimRequestsForTask(
            { areas: options.claimed ?? areas },
            getProject(ctx.tx, projectId),
          ),
          leaseExpiresAt: '2999-01-01T00:00:00.000Z',
        });
        if (!claims.ok) throw new Error(`claim conflict on ${claims.conflict.name}`);
        for (const to of path)
          transitionWorkstream(ctx, ws.id, {
            to,
            fence: null,
            ...(to === WorkstreamState.Queued && options.next
              ? { patch: { nextAction: options.next } }
              : {}),
          });
        return getWorkstreamRow(ctx.tx, ws.id);
      });
    const running = [WorkstreamState.Starting, WorkstreamState.Running];
    const verifying = [...running, WorkstreamState.Verifying];
    const sentBack = [...verifying, WorkstreamState.Queued];
    const uncommitted: NextAction = { kind: 'uncommitted', paths: ['src/ops/a.py'] };
    const alpha = run('Alpha', ['ui'], verifying);
    const gamma = run('Gamma', ['api'], verifying);
    const beta = run('Beta', ['web'], running);
    run('Delta', ['docs'], []);
    run('Sent', ['ops'], sentBack, { next: uncommitted });
    // Its next start needs Alpha's area as well as its own.
    run('Blocked', ['cli', 'ui'], sentBack, { claimed: ['cli'], next: uncommitted });

    type Held = Readonly<Record<string, readonly string[]>>;
    const rows: [string, WorkstreamRow, string, Held, string | null][] = [
      ['dirt nobody claims, held by Alpha', alpha, 'README.md', {}, null],
      ['dirt in a verifying run’s claim', gamma, 'src/ui/x.py', {}, 'Alpha'],
      ['dirt in a queued run’s claim', alpha, 'src/docs/z.md', {}, null],
      ['dirt in a sent-back run’s claim', alpha, 'src/ops/a.py', {}, 'Sent'],
      ['a sent-back run that needs the held run’s claim', alpha, 'src/cli/a.py', {}, null],
      ['the same run, held by another', gamma, 'src/cli/a.py', {}, 'Blocked'],
      ['dirt in a running run’s claim', alpha, 'src/web/y.py', {}, 'Beta'],
      ['the held run’s own claim', beta, 'src/web/y.py', {}, null],
      ['a held run that waits on a fix task', gamma, 'src/ui/x.py', { [alpha.id]: [] }, null],
      [
        'a held run that waits on the asking run',
        gamma,
        'src/ui/x.py',
        { [alpha.id]: ['src/api/a.py'] },
        null,
      ],
      [
        'a held run that waits on a third run that writes',
        gamma,
        'src/ui/x.py',
        { [alpha.id]: ['src/web/y.py'] },
        'Alpha',
      ],
    ];
    for (const [name, held, path, holds, owner] of rows) {
      const holdOf = (id: WorkstreamId) => holds[id] ?? null;
      expect.soft(foreignOwner(store.db, held, [path], holdOf)?.title ?? null, name).toBe(owner);
    }
  });
});
