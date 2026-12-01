import { ResearchTrigger, TopicEvery, type ProjectDto } from '@10db/contracts';
import {
  createTestStore,
  insertTopicDraft,
  listResearchRuns,
  patchResearchTopic,
  requireResearchTopic,
  saveResearchTopic,
  seedProject,
  type Store,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ManualClock } from '../clock';
import { createEventBus, createStateStore, type EventBus, type StateStore } from '../events';
import { silentLogger } from '../log';
import { createRadarSchedule } from './schedule';
import { createRadarRuns } from './runs';
import { createRadarTopics } from './topics';

let store: Store;
let closeStore: () => void;
let clock: ManualClock;
let bus: EventBus;
let state: StateStore;
let project: ProjectDto;
const stoppers: (() => void)[] = [];

beforeEach(() => {
  clock = new ManualClock(new Date('2026-12-01T12:00:00.000Z'));
  ({ store, close: closeStore } = createTestStore(() => clock.now()));
  bus = createEventBus();
  state = createStateStore(store, bus);
  project = seedProject(store);
});

afterEach(() => {
  for (const stop of stoppers.splice(0)) stop();
  closeStore();
});

/** The radar parts as one daemon start makes them, over the same database. */
function boot() {
  const runs = createRadarRuns({
    state,
    clock,
    log: silentLogger,
    engine: {
      queued: () => undefined,
      unretire: () => undefined,
      retire: () => Promise.resolve(),
      stop: () => Promise.resolve(),
    },
    inbox: { flag: () => undefined, notice: () => undefined },
  });
  const topics = createRadarTopics({
    state,
    clock,
    log: silentLogger,
    timeZone: 'America/New_York',
    runs,
    chat: {
      create: () => {
        throw new Error('no chat');
      },
      send: () => {
        throw new Error('no chat');
      },
      get: () => {
        throw new Error('no chat');
      },
      open: () => [],
      archive: () => Promise.reject(new Error('no chat')),
    },
    ceiling: { reached: () => null },
    inbox: { notice: () => undefined },
    releaseFeed: () => Promise.reject(new Error('no feed')),
  });
  const schedule = createRadarSchedule({
    state,
    clock,
    log: silentLogger,
    topics,
    subscribe: (listener) => bus.subscribe(listener),
  });
  stoppers.push(() => {
    schedule.stop();
    runs.stop();
  });
  return schedule;
}

// Value: protects=a topic runs on its rhythm once, however the daemon was started; fails_when=a topic due while
// the daemon was down is missed or runs again at the next start; why_new=the schedule's restart catch-up rule
// (decision: a missed topic runs once); no_claim=the run's session, the cap or the report
describe('the schedule', () => {
  it('runs a topic that came due while the daemon was down once, and not again after the next start', () => {
    const topicId = state.write((ctx) => {
      const draft = insertTopicDraft(ctx, { projects: { ids: [project.id] }, chatId: null });
      patchResearchTopic(
        ctx,
        draft.id,
        {
          name: 'Agent setup',
          objective: 'My agent setup stays current',
          rhythm: { every: TopicEvery.Daily, time: '07:00' },
        },
        undefined,
      );
      // Saved yesterday: due since 07:00 local, five hours before the daemon starts.
      saveResearchTopic(ctx, draft.id, '2026-12-01T07:00:00.000Z');
      return draft.id;
    });

    const first = boot();
    first.start();
    const runs = listResearchRuns(state.db);
    expect(runs.map((r) => r.topicId)).toEqual([topicId]);
    expect(runs[0]?.trigger).toBe(ResearchTrigger.Scheduled);
    const next = requireResearchTopic(state.db, topicId).nextDueAt;
    expect(next !== null && next > clock.now().toISOString()).toBe(true);

    // The daemon restarts: the topic's next time is tomorrow's, so nothing is due and nothing runs again.
    first.stop();
    const second = boot();
    second.start();
    expect(listResearchRuns(state.db)).toHaveLength(1);
  });
});
