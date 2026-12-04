import { execFileSync } from 'node:child_process';
import { createTestStore, patchWorkstream } from '@10db/db';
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
