import { join } from 'node:path';
import { CopyId, CopyName, parseProjectFile } from '@10db/contracts';
import { setProjectFile } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { madeWorktreeRoot, sweepOrphanStacks } from '../delivery';
import { WORKTREE_LOCK_PREFIX } from '../git';
import type { ComposeEngine, CopyStacks } from '../sandbox';
import { retireCut } from './copy-cut';

// Value: protects=a made copy's compose stack is removed before the rest of its parked stack is woken;
// fails_when=a profile copy's stack is started only to be removed, or a removed container stays parked;
// why_new=teardown and recovery (retiring a made copy); no_claim=real Docker removes what the labels name.

let h: DeliveryHarness;
beforeEach(() => {
  h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
});
afterEach(() => {
  h.close();
});

/** A project whose 10db.json names a copy profile. */
function withProfile(): void {
  h.state.write((c) => {
    setProjectFile(
      c,
      h.project.id,
      parseProjectFile(
        JSON.stringify({
          actions: {},
          copy: {
            compose: { files: ['compose.yml'], web: { service: 'proxy', port: 80 } },
            teardown: { name: 'Drop', command: 'true' },
          },
        }),
      ),
    );
  });
}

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
    withProfile();
    const folder = join(madeWorktreeRoot(h.ctx.worktreeRoot), 'made-copy');
    await h.ctx.git.addWorktree({
      repo: h.project.repoPath,
      path: folder,
      branch: 'try/abc123',
      startPoint: 'HEAD',
      lockReason: `${WORKTREE_LOCK_PREFIX}try_abc123abc123`,
    });
    const events: string[] = [];
    const stacks: CopyStacks = {
      containersOf: () =>
        Promise.resolve({
          engineDown: false,
          containers: [
            {
              id: 'web',
              socket: '/sock',
              project: 'p',
              service: 'proxy',
              workingDir: folder,
              running: true,
              ports: [],
            },
          ],
        }),
      stackOnPort: () => Promise.resolve([]),
    };
    const compose: ComposeEngine = {
      containersOf: (socket, project) =>
        Promise.resolve([
          {
            id: 'web',
            names: ['/web'],
            image: 'app',
            binds: [],
            composeDir: folder,
            composeProject: project,
            socket,
          },
        ]),
      removeContainer: () => {
        events.push('removed');
        return Promise.resolve();
      },
      networksOf: () => Promise.resolve([]),
      removeNetwork: () => Promise.resolve(),
      volumesOf: () => Promise.resolve([]),
      removeVolume: () => Promise.resolve(),
    };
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

  // Value: protects=a made copy retired while Docker is down has its stack removed later; fails_when=its
  // journal goes and nothing remembers the stack; why_new=recovery, an escaped bug from M7 (#1551);
  // no_claim=real Docker removes what the labels name.
  it('notes the stack for a later sweep when Docker is not running', async () => {
    withProfile();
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
