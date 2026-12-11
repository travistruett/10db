import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseProjectFile } from '@10db/contracts';
import { getBatch, getPullRequestCopy, setProjectFile, transitionBatch } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { opened, pathOf } from '../../test/delivery-worlds';
import { keepParked, parkedContainers, type ComposeEngine, type CopyStacks } from '../sandbox';
import { retireCopy, skipTeardown } from './copy-retire';
import { sweepOrphanStacks } from './orphan-stacks';

// Value: protects=a profile copy's compose stack is removed before its pinned teardown runs, and a
// removal that fails keeps the copy; fails_when=the stack outlives its copy, the parked stack is woken
// first, or a failed removal retires the copy anyway; why_new=teardown and recovery (retiring a copy);
// no_claim=real Docker removes what the labels name.

const SOCKET = '/var/run/docker.sock';
let h: DeliveryHarness;
let ran: string;

beforeEach(() => {
  h = createDeliveryHarness({ workspaceMode: 'worktree' }, { trigger: false });
  ran = join(h.dataDir, 'order');
});
afterEach(() => {
  h.close();
});

/** A project whose 10db.json names a copy profile whose teardown notes that it ran. */
function withProfile(command = `echo teardown >> '${ran}'`): void {
  const text = JSON.stringify({
    actions: {},
    copy: {
      compose: { files: ['compose.yml'], web: { service: 'proxy', port: 80 } },
      teardown: { name: 'Drop', command },
    },
  });
  h.state.write((c) => {
    setProjectFile(c, h.project.id, parseProjectFile(text));
  });
}

/** The engine's view of a copy's stack, and what removing it did, in order. */
function engines(folder: string, options: { down?: boolean; fail?: boolean } = {}) {
  const events: string[] = [];
  const stacks: CopyStacks = {
    containersOf: () =>
      Promise.resolve({
        engineDown: options.down === true,
        containers:
          options.down === true
            ? []
            : [
                {
                  id: 'web',
                  socket: SOCKET,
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
      return options.fail === true ? Promise.reject(new Error('refused')) : Promise.resolve();
    },
    networksOf: () => Promise.resolve([]),
    removeNetwork: () => Promise.resolve(),
    volumesOf: () => Promise.resolve([]),
    removeVolume: () => Promise.resolve(),
  };
  return { events, stacks, compose };
}

async function closedCopy(teardown?: string) {
  withProfile(teardown);
  const { batch } = await opened(h);
  h.state.write((c) => {
    transitionBatch(c, batch.id, { to: 'SHIPPING' });
    transitionBatch(c, batch.id, { to: 'CLOSED' });
  });
  return batch;
}

describe('retiring a profile copy removes its compose stack before its teardown', () => {
  it('removes the stack first, never wakes what was parked, and goes on', async () => {
    const batch = await closedCopy();
    const { events, stacks, compose } = engines(pathOf(batch));
    let woken = 0;
    h.state.write((w) => {
      keepParked(w, batch.id, [{ socket: SOCKET, id: 'web', name: 'web' }]);
    });
    const ctx = {
      ...h.ctx,
      copyStacks: stacks,
      composeEngine: compose,
      copyContainers: {
        list: () => Promise.resolve({ containers: [], failed: [] }),
        stop: () => Promise.resolve(),
        start: () => {
          woken += 1;
          return Promise.resolve('started' as const);
        },
        starting: () => Promise.resolve(false),
      },
    };

    expect(await retireCopy(ctx, batch.id, new AbortController().signal)).toBe('retired');

    expect(events).toEqual(['removed']);
    expect(readFileSync(ran, 'utf8')).toBe('teardown\n');
    expect(woken).toBe(0);
    expect(parkedContainers(h.state.db, batch.id)).toEqual([]);
  });

  it('keeps the copy retiring, with the card, when the stack cannot be removed', async () => {
    const batch = await closedCopy();
    const { stacks, compose } = engines(pathOf(batch), { fail: true });

    expect(
      await retireCopy(
        { ...h.ctx, copyStacks: stacks, composeEngine: compose },
        batch.id,
        new AbortController().signal,
      ),
    ).toBe('failed');

    expect(() => readFileSync(ran, 'utf8')).toThrow();
    expect(h.only(h.cards()).title).toContain('was not cleaned up');
    expect(getBatch(h.store.db, batch.id).worktreePath).not.toBeNull();
    expect(getPullRequestCopy(h.store.db, batch.id)?.retiredAt).toBeNull();
  });

  it('retires with one notice when Docker is not running', async () => {
    const batch = await closedCopy();
    const { stacks, compose } = engines(pathOf(batch), { down: true });

    expect(
      await retireCopy(
        { ...h.ctx, copyStacks: stacks, composeEngine: compose },
        batch.id,
        new AbortController().signal,
      ),
    ).toBe('retired');

    expect(readFileSync(ran, 'utf8')).toBe('teardown\n');
    expect(h.cards()).toEqual([]);
    expect(h.notices().map((n) => n.line)).toEqual([
      expect.stringContaining("Docker wasn't running, so 10db removed none of"),
    ]);
  });
});

// Value: protects=a stack left by a retire during a Docker outage is removed once Docker is back, and only
// then; fails_when=the stack stays for good, or one whose folder still exists (a copy that is still there) or
// one the builder chose to keep is removed with its volumes; why_new=recovery and data loss, an escaped bug
// from M7 (#1551); no_claim=real Docker removes what the labels name.
describe('a stack left by a retire while Docker was down', () => {
  const never = (): AbortSignal => new AbortController().signal;
  const retireDown = async (batch: Awaited<ReturnType<typeof closedCopy>>) => {
    const down = engines(pathOf(batch), { down: true });
    return retireCopy(
      { ...h.ctx, copyStacks: down.stacks, composeEngine: down.compose },
      batch.id,
      never(),
    );
  };
  const sweptOver = async (folder: string): Promise<readonly string[]> => {
    const up = engines(folder);
    await sweepOrphanStacks(
      { ...h.ctx, copyStacks: up.stacks, composeEngine: up.compose },
      never(),
    );
    return up.events;
  };

  it('is removed by a later sweep, once, and never while its folder exists', async () => {
    const batch = await closedCopy();
    const folder = pathOf(batch);
    expect(await retireDown(batch)).toBe('retired');

    expect(await sweptOver(h.repo)).toEqual([]);
    expect(await sweptOver(folder)).toEqual(['removed']);
    expect(await sweptOver(folder)).toEqual([]);
  });

  it('is left alone once the builder chose Remove anyway', async () => {
    const batch = await closedCopy('exit 1');
    const folder = pathOf(batch);
    expect(await retireDown(batch)).toBe('failed');

    await skipTeardown(h.ctx, batch.id);
    expect(await retireCopy(h.ctx, batch.id, never())).toBe('retired');

    expect(await sweptOver(folder)).toEqual([]);
  });
});
