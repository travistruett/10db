import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  claimRequestsForTask,
  acquireClaims,
  createTestStore,
  listInbox,
  seedProject,
  transitionWorkstream,
} from '@10db/db';
import { WorkstreamState, type ProjectDto } from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { noticesPosted } from '../../test/notices-posted';
import {
  createTempRepo,
  seedWorkstream,
  tempDir,
  waitForAsync,
  type TempDir,
} from '../../test/fixtures';
import { ManualClock } from '../clock';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { createGit } from '../git';
import { createInboxService, type InboxService } from '../inbox';
import { silentLogger } from '../log';
import { createWatcher, type WatchFn, type Watcher } from './index';

interface Handlers {
  onChange(rel: string): void;
  onError(error: Error): void;
}

let close: () => void;
let base: ReturnType<typeof createTestStore>['store'];
let state: StateStore;
let inbox: InboxService;
let repo: TempDir;
let probeDir: TempDir;
let project: ProjectDto;
let clock: ManualClock;
let open: Map<string, Handlers>;
let watcher: Watcher;

beforeEach(() => {
  ({ store: base, close } = createTestStore());
  state = createStateStore(base, createEventBus());
  inbox = createInboxService({ state, onParkedAnswer: () => undefined });
  repo = createTempRepo();
  probeDir = tempDir('probe');
  project = seedProject(base, { repoPath: repo.path });
  clock = new ManualClock();
  open = new Map();
  const watch: WatchFn = (root, onChange, onError) => {
    open.set(root, { onChange, onError });
    return {
      close() {
        open.delete(root);
      },
    };
  };
  watcher = createWatcher({
    state,
    inbox,
    git: createGit(),
    logger: silentLogger,
    clock,
    watch,
    batchMs: 500,
    strayWaitMs: 0,
    probeDir: probeDir.path,
  });
  const { task, workstream } = seedWorkstream(base, { project, title: 'Alpha', areas: ['api'] });
  state.write((ctx) => {
    acquireClaims(ctx, {
      projectId: project.id,
      workstreamId: workstream.id,
      requests: claimRequestsForTask(task, project),
      leaseExpiresAt: '2999-01-01T00:00:00.000Z',
    });
    transitionWorkstream(ctx, workstream.id, { to: WorkstreamState.Starting, fence: null });
    transitionWorkstream(ctx, workstream.id, { to: WorkstreamState.Running, fence: null });
  });
});
afterEach(() => {
  watcher.stop();
  close();
  repo.cleanup();
  probeDir.cleanup();
});

/** The system delivering the event for the probe's file, as it does when it is healthy. */
const hearProbe = (): void => {
  open.get(probeDir.path)?.onChange('probe');
};
const stallCards = (states: ('OPEN' | 'RESOLVED')[]) =>
  listInbox(base.db, { states }).filter((card) => card.title.includes('file changes'));
const strayPaths = (): string[] =>
  noticesPosted(base.db)
    .filter((n) => n.key.startsWith('stray-write:'))
    .map((n) => n.body.split('\n')[0] ?? '');

describe('file events that stop arriving', () => {
  // Value: protects=a healthy machine with quiet lanes raises no stall card;
  // fails_when=a probe event that arrives on time is counted as a stall;
  // why_new=core (the watcher): a false stall would tell the builder to restart a healthy Mac;
  // no_claim=a daemon that slept through the wait, or a real FSEvents stall
  it('raises no card while events arrive', () => {
    watcher.sync();
    for (let i = 0; i < 6; i++) {
      hearProbe();
      clock.advance(30_000);
    }
    expect(stallCards(['OPEN', 'RESOLVED'])).toEqual([]);
  });

  // Value: protects=a stall of file events is told to the builder only once it has lasted ten minutes, closes itself
  // when events return, and a write made during it is flagged once they do; fails_when=a stall that ends sooner is
  // told, the card never opens, never closes, or the write made while events were stopped is never looked at again;
  // why_new=core (the watcher): the 2026-11-05 fseventsd stall dropped every event for hours, and 20 cards for stalls
  // of under five minutes followed; no_claim=that events resume the same way on a real Mac
  it('tells the builder events stopped, flags a write made meanwhile once they return, and closes itself', async () => {
    watcher.sync();
    clock.advance(9 * 60_000);
    expect(stallCards(['OPEN', 'RESOLVED'])).toEqual([]);
    clock.advance(2 * 60_000);
    const [card, ...others] = stallCards(['OPEN']);
    expect(others).toEqual([]);
    expect(card?.title).toBe('Your Mac has stopped telling 10db about file changes');
    expect(card?.body).toContain('restarting your Mac');
    expect(card?.body).toContain('flagged late rather than lost');

    // A write while nothing is delivered: no event for it, so nothing is flagged yet.
    mkdirSync(dirname(join(repo.path, 'docs/missed.md')), { recursive: true });
    writeFileSync(join(repo.path, 'docs/missed.md'), 'x');
    expect(strayPaths()).toEqual([]);

    hearProbe();
    expect(stallCards(['OPEN'])).toEqual([]);
    expect(stallCards(['RESOLVED'])).toHaveLength(1);
    await waitForAsync(async () => {
      clock.advance(500);
      await watcher.flush();
      return strayPaths().includes('docs/missed.md');
    });
  });

  // Value: protects=the stall probe coming back after its own watch fails; fails_when=a probe with no watch
  // stays "running" and reads every later write as unheard; why_new=core (the watcher), audit bug 106;
  // no_claim=a real FSEvents error
  it('watches again at the next sync when the probe loses its watch', () => {
    watcher.sync();
    open.get(probeDir.path)?.onError(new Error('lost'));
    expect(open.has(probeDir.path)).toBe(false);
    watcher.sync();
    expect(open.has(probeDir.path)).toBe(true);
  });
});
