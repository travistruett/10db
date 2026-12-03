import {
  CHAT_DEFAULT_TITLE,
  ConversationOwnerKind,
  ConversationProfile,
  ConversationState,
  mintId,
  type ChatId,
} from '@10db/contracts';
import {
  createTestStore,
  insertChat,
  insertConversation,
  listResearchFindings,
  seedProject,
  getChat,
  listItems,
  conversationOf,
  type Store,
} from '@10db/db';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { ManualClock } from '../clock';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { silentLogger } from '../log';
import { createRadarRuns, type RadarRuns } from './runs';
import { createRadarTriage } from './triage';

// Discuss goes back to the discussion a finding or a report already has, and starts no turn of its own.

let store: Store;
let closeStore: () => void;
let state: StateStore;
let runs: RadarRuns;

beforeEach(() => {
  const clock = new ManualClock();
  ({ store, close: closeStore } = createTestStore(() => clock.now()));
  state = createStateStore(store, createEventBus());
  runs = createRadarRuns({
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
});

afterEach(() => {
  runs.stop();
  closeStore();
});

const unused = (): never => {
  throw new Error('not used by Discuss');
};

it('Discuss on a finding or a report returns its open chat and makes no second one', () => {
  const project = seedProject(store);
  const started = runs.start({ text: 'Is caching worth it?', projects: { ids: [project.id] } });
  const radar = conversationOf(state.db, { kind: ConversationOwnerKind.Radar, id: started.id });
  if (radar === null) throw new Error('no conversation');
  runs.fileReport(radar.id, {
    brief: 'One thing to try.',
    findings: [
      {
        verdict: 'try',
        title: 'Cache the index',
        lenses: ['speed'],
        size: 'small',
        confidence: 'medium',
        whatChanged: 'A new cache API.',
        whereItTouches: 'src/api',
        ifYouDo: 'Faster.',
        ifYouDont: 'Same.',
        nextStep: 'Try it.',
        evidencePaths: ['src/api/index.ts'],
        projectId: project.id,
        sources: [{ url: 'https://example.com/a', title: 'A post', kind: 'lead' }],
      },
    ],
    claims: [{ claim: 'It caches', url: 'https://example.com/a' }],
    setAside: [],
  });
  const made: ChatId[] = [];
  const triage = createRadarTriage(
    {
      state,
      services: { createTask: unused, recordDecision: unused, createPrinciple: unused },
      chat: {
        create: (input) =>
          state.write((ctx) => {
            const id = mintId('Chat');
            const conversation = insertConversation(ctx, {
              projectId: input.projectId,
              owner: { kind: ConversationOwnerKind.Chat, id },
              profile: ConversationProfile.Explore,
              state: ConversationState.IdleCold,
            });
            made.push(id);
            return insertChat(ctx, {
              id,
              projectId: input.projectId,
              conversationId: conversation.id,
              title: CHAT_DEFAULT_TITLE,
              tabPosition: input.tabPosition,
            });
          }),
        get: (id) => getChat(state.db, id),
        open: () => made,
      },
      changed: () => undefined,
      archived: () => undefined,
    },
    () => [],
  );
  const [finding] = listResearchFindings(state.db, started.id);
  if (finding === undefined) throw new Error('no finding');

  const first = triage.discuss(finding.id, {});
  const again = triage.discuss(finding.id, {});
  expect(again.chatId).toBe(first.chatId);
  const report = triage.discussReport(started.id, {});
  expect(triage.discussReport(started.id, {}).chatId).toBe(report.chatId);
  expect(made).toHaveLength(2);
  // Neither chat has a message: the setup waits for the builder's first one.
  for (const chat of made) {
    const row = getChat(state.db, chat);
    expect(listItems(state.db, row.conversationId)).toEqual([]);
  }
});
