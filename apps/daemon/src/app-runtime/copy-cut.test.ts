import { join } from 'node:path';
import { CopyId, CopyName } from '@10db/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { engines, withProfile } from '../../test/profile-stack';
import { madeWorktreeRoot, sweepOrphanStacks } from '../delivery';
import { WORKTREE_LOCK_PREFIX } from '../git';
import type { ComposeEngine, CopyStacks } from '../sandbox';
import { retireCut } from './copy-cut';

let h: DeliveryHarness;
beforeEach(() => {
  h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
});

const journalOf = (folder: string) => ({
  copyId: CopyId.parse('abc123abc123'),
  copyName: CopyName.parse('made-copy'),
  projectId: h.project.id,
  branch: 'try/abc123',
  path: folder,
  sha: null,
  share: null,
  standing: null,
  teardownCommand: 'true',
  port: 4100,
});

/** An engine with nothing to remove. */
const noCompose: ComposeEngine = {
  containersOf: () => Promise.resolve([]),
  removeContainer: () => Promise.resolve(),
  networksOf: () => Promise.resolve([]),
  removeNetwork: () => Promise.resolve(),
  volumesOf: () => Promise.resolve([]),
  removeVolume: () => Promise.resolve(),
};

describe('retiring a made copy with a copy profile', () => {
  it('removes its stack first, forgets what went, then wakes what is left before the teardown', async () => {
    withProfile(h);
    const folder = join(madeWorktreeRoot(h.ctx.worktreeRoot), 'made-copy');
    await h.ctx.git.addWorktree({
      repo: h.project.repoPath,
      path: folder,
      branch: 'try/abc123',
      startPoint: 'HEAD',
      lockReason: `${WORKTREE_LOCK_PREFIX}try_abc123abc123`,
    });
    const { events, stacks, compose } = engines(() => folder);
    const forgotten: string[] = [];

    const result = await retireCut(
      { ...h.ctx, copyStacks: stacks, composeEngine: compose, dataDir: h.dataDir },
      journalOf(folder),
      {
        tearDown: true,
        signal: new AbortController().signal,
        parked: {
          forget: (ids) => {
            forgotten.push(...ids);
            return Promise.resolve();
          },
          wake: () => {
            events.push('woke');
            return Promise.resolve(true);
          },
        },
      },
    );

    expect(result).toBe('removed');
    expect(events).toEqual(['removed', 'woke']);
    expect(forgotten).toEqual(['web']);
  });

  it('notes the stack for a later sweep when Docker is not running', async () => {
    withProfile(h);
    const folder = join(madeWorktreeRoot(h.ctx.worktreeRoot), 'made-copy');
    const asked: string[] = [];
    const down: CopyStacks = {
      containersOf: () => Promise.resolve({ engineDown: true, containers: [] }),
      stackOnPort: () => Promise.resolve([]),
    };
    const up: CopyStacks = {
      containersOf: (project) => {
        asked.push(project);
        return Promise.resolve({ engineDown: false, containers: [] });
      },
      stackOnPort: () => Promise.resolve([]),
    };

    await retireCut(
      { ...h.ctx, copyStacks: down, composeEngine: noCompose, dataDir: h.dataDir },
      journalOf(folder),
      { tearDown: true, signal: new AbortController().signal },
    );
    await sweepOrphanStacks(
      { ...h.ctx, copyStacks: up, composeEngine: noCompose },
      new AbortController().signal,
    );

    expect(asked).toContain('made-copy');
  });
});
