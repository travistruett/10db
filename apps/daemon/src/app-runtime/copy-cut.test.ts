import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { CopyId, CopyName } from '@10db/contracts';
import { listAppSettings, patchProject } from '@10db/db';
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

// Every try of a project with no teardown yet once left a whole stack running, its folder already gone.
describe('retiring a made copy with no copy profile', () => {
  const folder = () => join(madeWorktreeRoot(h.ctx.worktreeRoot), 'made-copy');
  const madeCopy = () =>
    h.ctx.git.addWorktree({
      repo: h.project.repoPath,
      path: folder(),
      branch: 'try/abc123',
      startPoint: 'HEAD',
      lockReason: `${WORKTREE_LOCK_PREFIX}try_abc123abc123`,
    });
  const retire = async (options: { teardownCommand?: string; stackIn?: string } = {}) => {
    const asked: string[] = [];
    const left: string[] = [];
    const removals: { teardownRan: boolean }[] = [];
    const { stacks, compose } = engines(() => options.stackIn ?? folder());
    const result = await retireCut(
      {
        ...h.ctx,
        dataDir: h.dataDir,
        copyStacks: {
          ...stacks,
          containersOf: (project) => {
            asked.push(project);
            return stacks.containersOf(project);
          },
        },
        composeEngine: {
          ...compose,
          removeContainer: () => {
            removals.push({ teardownRan: existsSync(join(folder(), 'torn')) });
            return Promise.resolve();
          },
        },
      },
      { ...journalOf(folder()), teardownCommand: options.teardownCommand ?? null },
      {
        tearDown: true,
        signal: new AbortController().signal,
        onLeftStack: (project) => left.push(project),
      },
    );
    return { result, asked, left, removals };
  };

  it('removes the stack named for the copy when the project has no teardown, and says so', async () => {
    h.state.write((w) => patchProject(w, h.project.id, { sandboxDocker: true }));
    await madeCopy();
    const { result, asked, left, removals } = await retire();
    expect(result).toBe('removed');
    // Only the copy's own name is ever asked for, so no other stack can be taken.
    expect(new Set(asked)).toEqual(new Set(['made-copy']));
    expect(removals).toEqual([{ teardownRan: false }]);
    expect(left).toEqual(['made-copy']);
    expect(existsSync(folder())).toBe(false);
  });

  it('runs the project’s teardown before it removes what that left', async () => {
    h.state.write((w) => patchProject(w, h.project.id, { sandboxDocker: true }));
    await madeCopy();
    const { removals } = await retire({ teardownCommand: 'touch torn' });
    expect(removals).toEqual([{ teardownRan: true }]);
  });

  it('still removes the copy when Docker hangs, and notes the stack for a later sweep', async () => {
    h.state.write((w) => patchProject(w, h.project.id, { sandboxDocker: true }));
    await madeCopy();
    const hung: CopyStacks = {
      containersOf: () => Promise.reject(new Error('timed out')),
      stackOnPort: () => Promise.resolve([]),
    };
    const result = await retireCut(
      { ...h.ctx, copyStacks: hung, composeEngine: noCompose, dataDir: h.dataDir },
      { ...journalOf(folder()), teardownCommand: null },
      { tearDown: true, signal: new AbortController().signal },
    );
    expect(result).toBe('removed');
    expect(existsSync(folder())).toBe(false);
    expect(listAppSettings(h.state.db, 'orphan-stack:')).toHaveLength(1);
  });

  it('leaves a stack that runs from another folder, and asks nothing with Docker off', async () => {
    await madeCopy();
    expect((await retire()).asked).toEqual([]);
    h.state.write((w) => patchProject(w, h.project.id, { sandboxDocker: true }));
    await madeCopy();
    const other = await retire({ stackIn: h.project.repoPath });
    expect(other.removals).toEqual([]);
    expect(other.left).toEqual([]);
  });
});
