import { execFileSync } from 'node:child_process';
import {
  createTestStore,
  insertBatch,
  insertTask,
  insertWorkstream,
  patchWorkstream,
  transitionBatch,
} from '@10db/db';
import { describe, expect, it } from 'vitest';
import { createTempRepo, isolatedGitEnv, seedWorkstream } from '../../test/fixtures';
import { createGit, resolveGit } from '../git';
import { resolveLaneOwner } from './lane-owner';

describe('the owner of a commit a lane needs', () => {
  it('is the task of the earliest run when several lane branches hold the commit', async () => {
    const repo = createTempRepo();
    const { store, close } = createTestStore();
    try {
      const git = (...args: string[]) =>
        execFileSync('git', ['-C', repo.path, ...args], {
          env: isolatedGitEnv(),
          encoding: 'utf8',
        }).trim();
      const first = seedWorkstream(store, { repoPath: repo.path });
      const { project } = first;
      const later = seedWorkstream(store, { project, title: 'Later' });
      const asker = seedWorkstream(store, { project, title: 'Asker' });
      const commit = git('commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'The readers');
      // The later run's branch name sorts before the earlier run's.
      for (const [run, laneBranch] of [
        [first, '10db/lane/ffffffff'],
        [later, '10db/lane/00000000'],
      ] as const) {
        git('branch', laneBranch, commit);
        store.write((ctx) => {
          patchWorkstream(ctx, run.workstream.id, null, { laneBranch });
        });
      }

      const owner = await resolveLaneOwner(
        { db: store.db, git: createGit({ bin: await resolveGit() }) },
        asker.workstream.id,
        { commit },
      );

      expect(owner).toEqual({ kind: 'task', taskId: first.task.id });
    } finally {
      close();
      repo.cleanup();
    }
  });
});

describe('a commit already on the run’s batch branch', () => {
  /**
   * A project whose batch has `batchBranch` at the base commit (none when null, as before the batch is
   * cut), and a batched asker with no branch of its own, or `rowBranch`. `commit` is on no branch yet.
   */
  function setup(opts: { batchBranch: string | null; rowBranch?: string }) {
    const repo = createTempRepo();
    const { store, close } = createTestStore();
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', repo.path, ...args], {
        env: isolatedGitEnv(),
        encoding: 'utf8',
      }).trim();
    const other = seedWorkstream(store, { repoPath: repo.path, title: 'Other' });
    const base = git('rev-parse', 'HEAD');
    const batch = store.write((ctx) => {
      const inserted = insertBatch(ctx, {
        projectId: other.project.id,
        title: 'Greetings',
        baseBranch: 'main',
      });
      return opts.batchBranch === null
        ? inserted
        : transitionBatch(ctx, inserted.id, {
            to: 'OPEN',
            patch: { branch: opts.batchBranch, baseSha: base },
          });
    }).value;
    if (opts.batchBranch !== null) git('branch', opts.batchBranch, base);
    const askerTask = store.write((ctx) =>
      insertTask(ctx, other.project.id, {
        title: 'Asker',
        acceptanceCriteria: ['it works'],
        areas: ['api'],
      }),
    ).value;
    const asker = store.write((ctx) =>
      insertWorkstream(ctx, askerTask.id, {
        first: { model: 'claude-sonnet-5-5', effort: 'medium' },
        batchId: batch.id,
      }),
    ).value;
    if (opts.rowBranch !== undefined) {
      const branch = opts.rowBranch;
      store.write((ctx) => {
        patchWorkstream(ctx, asker.id, null, { branch });
      });
    }
    const commit = git('commit-tree', 'HEAD^{tree}', '-p', base, '-m', 'The readers');
    const resolve = async () =>
      resolveLaneOwner({ db: store.db, git: createGit({ bin: await resolveGit() }) }, asker.id, {
        commit,
      });
    return {
      git,
      other,
      commit,
      store,
      resolve,
      cleanup: () => {
        close();
        repo.cleanup();
      },
    };
  }

  it('is recognized for a run with no branch of its own, though the project branch lacks it', async () => {
    const t = setup({ batchBranch: 'batch/greetings' });
    try {
      t.git('branch', '-f', 'batch/greetings', t.commit);

      const owner = await t.resolve();

      expect(owner.kind).toBe('none');
      const why = owner.kind === 'none' ? owner.why : '';
      expect(why).toContain(`${t.commit} is already on batch/greetings`);
      expect(why).toContain('Carry on.');
    } finally {
      t.cleanup();
    }
  });

  it('is not recognized from a stale row branch, and a real owner of the commit is still found', async () => {
    const t = setup({ batchBranch: 'batch/greetings', rowBranch: 'stale' });
    try {
      t.git('branch', 'stale', t.commit);

      const unowned = await t.resolve();
      const why = unowned.kind === 'none' ? unowned.why : '';
      expect(why).toContain("No other task's lane branch holds");
      expect(why).not.toContain('already on');

      t.git('branch', '10db/lane/abcdef01', t.commit);
      t.store.write((ctx) => {
        patchWorkstream(ctx, t.other.workstream.id, null, { laneBranch: '10db/lane/abcdef01' });
      });

      expect(await t.resolve()).toEqual({ kind: 'task', taskId: t.other.task.id });
    } finally {
      t.cleanup();
    }
  });

  it('never falls back to the row branch while the batch has no branch', async () => {
    const t = setup({ batchBranch: null, rowBranch: 'stale' });
    try {
      t.git('branch', 'stale', t.commit);

      const owner = await t.resolve();

      const why = owner.kind === 'none' ? owner.why : '';
      expect(why).toContain("No other task's lane branch holds");
    } finally {
      t.cleanup();
    }
  });
});
