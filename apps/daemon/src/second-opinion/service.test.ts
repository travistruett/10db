import {
  ConversationOwnerKind,
  ConversationProfile,
  ConversationState,
  mintId,
  SecondOpinionInclude,
  SecondOpinionLens,
} from '@10db/contracts';
import {
  createTestStore,
  insertChat,
  insertConversation,
  seedAccount,
  seedProject,
} from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { createEventBus, createStateStore } from '../events';
import { createSecondOpinions } from './service';

let handle: ReturnType<typeof createTestStore> | undefined;
afterEach(() => {
  handle?.close();
  handle = undefined;
});

/** A real store with a chat, a second account of another provider, and the service over them. */
function setup() {
  handle = createTestStore();
  const { store } = handle;
  const project = seedProject(store);
  seedAccount(store, { kind: 'codex_signin', label: 'ChatGPT plan' });
  const state = createStateStore(store, createEventBus());
  const chatId = mintId('Chat');
  state.write((ctx) => {
    const conv = insertConversation(ctx, {
      projectId: project.id,
      owner: { kind: ConversationOwnerKind.Chat, id: chatId },
      profile: ConversationProfile.Explore,
      state: ConversationState.IdleCold,
    });
    insertChat(ctx, {
      id: chatId,
      projectId: project.id,
      conversationId: conv.id,
      title: 'Chat',
      tabPosition: 0,
    });
  });
  const opinions = createSecondOpinions({
    state,
    // The chat service's two calls the opinion makes: the models an account offers, and the fill turn.
    chat: {
      models: () => ({
        default: 'm1',
        offered: [
          { model: 'm1', tier: null },
          { model: 'm2', tier: null },
        ],
        webSearch: false,
      }),
      carryOn: () => undefined,
    },
    runs: {
      start: () => undefined,
      stop: () => Promise.resolve(),
    },
    now: () => new Date('2026-12-08T10:00:00Z'),
  });
  return { opinions, chatId };
}

const filled = {
  lens: SecondOpinionLens.PokeHoles,
  question: null,
  brief: 'Poke holes in the migration order.',
  include: [SecondOpinionInclude.Plan],
};

describe('a second opinion', () => {
  it("leaves the builder's brief alone when the agent fills after an edit", () => {
    const { opinions, chatId } = setup();
    const draft = opinions.openDraft(chatId);
    // The agent never adds what the defaults leave out, and never ticks the conversation.
    const first = opinions.fillDraft(chatId, {
      ...filled,
      include: [SecondOpinionInclude.Repository, SecondOpinionInclude.Conversation],
    });
    expect(first.include).toEqual([SecondOpinionInclude.Repository]);
    expect(first.id).toBe(draft.id);
    expect(first.brief).toBe(filled.brief);

    opinions.edit(draft.id, { include: [] });
    expect(opinions.fillDraft(chatId, filled).include).toEqual([]);
    opinions.edit(draft.id, { brief: 'My own words.' });
    const second = opinions.fillDraft(chatId, { ...filled, brief: 'The agent again.' });
    expect(second.brief).toBe('My own words.');
    expect(second.briefEdited).toBe(true);
  });
});
