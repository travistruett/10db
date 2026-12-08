import {
  ConflictError,
  ConversationItemId,
  ConversationOwnerKind,
  ConversationProfile,
  ConversationState,
  InvalidError,
  mintId,
  SecondOpinionInclude,
  SecondOpinionLens,
  SecondOpinionState,
  type SecondOpinionBody,
} from '@10db/contracts';
import {
  archiveAccount,
  createTestStore,
  getChat,
  getConversation,
  getItem,
  insertChat,
  insertConversation,
  patchConversation,
  seedAccount,
  seedProject,
} from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { createEventBus, createStateStore } from '../events';
import { createSecondOpinions } from './service';
import { readOpinion } from './store';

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
  const other = seedAccount(store, { kind: 'codex_signin', label: 'ChatGPT plan' });
  const state = createStateStore(store, createEventBus());
  const chatId = mintId('Chat');
  const conversationId = state.write((ctx) => {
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
    return conv.id;
  });
  const started: SecondOpinionBody[] = [];
  const asked: string[] = [];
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
      carryOn: (_id, text) => {
        asked.push(text);
      },
    },
    runs: {
      start: (opinion) => {
        started.push(opinion);
      },
      stop: () => Promise.resolve(),
    },
    now: () => new Date('2026-12-08T10:00:00Z'),
  });
  return { store, state, opinions, chatId, conversationId, other, started, asked };
}

const filled = {
  lens: SecondOpinionLens.PokeHoles,
  question: null,
  brief: 'Poke holes in the migration order.',
  include: [SecondOpinionInclude.Plan],
};

describe('a second opinion', () => {
  it("puts the new account's default model in place of the old one's when the account changes", () => {
    const { opinions, chatId, other, started, state } = setup();
    const draft = opinions.openDraft(chatId);
    opinions.edit(draft.id, { brief: 'Check', model: 'a-model-only-the-old-account-has' });
    const own = getConversation(state.db, getChat(state.db, chatId).conversationId).accountId;
    expect(opinions.edit(draft.id, { accountId: own }).model).toBe('m1');
    expect(opinions.edit(draft.id, { accountId: other.id }).model).toBe('m1');
    expect(opinions.ask(draft.id).state).toBe(SecondOpinionState.Running);
    expect(started).toHaveLength(1);
  });

  it('opens a Draft, takes the builder edit, and Ask moves it to Running with the run started', () => {
    const { state, opinions, chatId, other, started, asked } = setup();
    const draft = opinions.openDraft(chatId);
    expect(draft.state).toBe(SecondOpinionState.Draft);
    // The default account is the one whose provider differs from the chat's.
    expect(draft.accountId).toBe(other.id);
    expect(asked).toHaveLength(1);
    expect(opinions.openDraft(chatId).id).toBe(draft.id);
    expect(asked).toHaveLength(1);

    opinions.edit(draft.id, { brief: 'Does the order of migrations hold?', model: 'm2' });
    const running = opinions.ask(draft.id);
    expect(running.state).toBe(SecondOpinionState.Running);
    expect(started.map((s) => s.id)).toEqual([draft.id]);
    // The item itself holds the new state: a window reads it from there.
    const stored = readOpinion(state.db, draft.id).body;
    expect(stored).toMatchObject({
      state: SecondOpinionState.Running,
      brief: 'Does the order of migrations hold?',
      model: 'm2',
      startedAt: '2026-12-08T10:00:00.000Z',
    });
    expect(getItem(state.db, ConversationItemId.parse(draft.id)).kind).toBe('second_opinion');
  });

  it('refuses Ask with its reason: twice, an empty brief, a gone account, a sealed chat', () => {
    const { state, opinions, chatId, conversationId, other, store } = setup();
    const empty = opinions.openDraft(chatId);
    expect(() => opinions.ask(empty.id)).toThrow(InvalidError);
    expect(() => opinions.ask(empty.id)).toThrow(/brief/);

    opinions.edit(empty.id, { brief: 'Review this.' });
    store.write((ctx) => archiveAccount(ctx, other.id));
    expect(() => opinions.ask(empty.id)).toThrow(/no longer exists/);
    opinions.edit(empty.id, { accountId: null });
    expect(() => opinions.ask(empty.id)).toThrow(/Pick an account/);

    opinions.edit(empty.id, {
      accountId: getConversation(state.db, getChat(state.db, chatId).conversationId).accountId,
      model: 'm1',
    });
    state.write((ctx) =>
      patchConversation(ctx, conversationId, { state: ConversationState.Sealed }),
    );
    expect(() => opinions.ask(empty.id)).toThrow(ConflictError);
    state.write((ctx) =>
      patchConversation(ctx, conversationId, { state: ConversationState.IdleCold }),
    );

    const running = opinions.ask(empty.id);
    expect(running.state).toBe(SecondOpinionState.Running);
    expect(() => opinions.ask(empty.id)).toThrow(/running/);
    expect(() => opinions.edit(empty.id, { brief: 'again' })).toThrow(ConflictError);
  });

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
