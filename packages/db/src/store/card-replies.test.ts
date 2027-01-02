import {
  ConversationItemAuthor,
  ConversationItemKind,
  ConversationOwnerKind,
  ConversationProfile,
  ConversationState,
  InboxState,
  mintId,
} from '@10db/contracts';
import { expect, it } from 'vitest';
import { cardRepliesAfterClose } from './card-replies';
import { insertChat } from './chats';
import { insertItem } from './conversation-items';
import { insertConversation, patchConversation } from './conversations';
import { insertInboxItem, updateInboxItem } from './inbox';
import { createTestStore, seedProject } from './test-support';

it('keeps a reply that ends after its card was answered, and no other', () => {
  let now = 0;
  const at = (minute: number): string =>
    new Date(Date.UTC(2027, 0, 1, 9) + minute * 60_000).toISOString();
  const { store, close } = createTestStore(() => new Date(at(now)));
  const project = seedProject(store);
  const card = store.write((ctx) =>
    insertInboxItem(ctx, {
      projectId: project.id,
      kind: 'question',
      title: 'File it?',
      body: '',
      options: [],
      recommendation: null,
      category: 'design',
      urgency: 'normal',
      detail: null,
      foldKey: null,
      targets: [],
    }),
  ).value;
  const conversation = store.write((ctx) => {
    const id = mintId('Chat');
    const made = insertConversation(ctx, {
      projectId: project.id,
      owner: { kind: ConversationOwnerKind.Chat, id },
      profile: ConversationProfile.Explore,
      state: ConversationState.Running,
    });
    insertChat(ctx, {
      id,
      projectId: project.id,
      conversationId: made.id,
      title: 'File it?',
      tabPosition: null,
      aboutCardId: card.id,
    });
    return made.id;
  }).value;
  const say = (minute: number, author: 'builder' | 'agent', text: string): void => {
    now = minute;
    store.write((ctx) => {
      insertItem(ctx, conversation, {
        author: ConversationItemAuthor[author === 'builder' ? 'Builder' : 'Agent'],
        kind:
          author === 'builder' ? ConversationItemKind.Message : ConversationItemKind.AgentMessage,
        body: { text },
      });
    });
  };
  const turn = (state: ConversationState): void => {
    store.write((ctx) => {
      patchConversation(ctx, conversation, { state });
    });
  };
  const replies = () => cardRepliesAfterClose(store.db, at(0)).map((r) => [r.at, r.text]);

  say(1, 'builder', 'What is it?');
  say(2, 'agent', 'A slow start.');
  say(3, 'builder', 'Go ahead and start it?');
  now = 4;
  store.write((ctx) => {
    updateInboxItem(ctx, card.id, { state: InboxState.Answered });
  });
  turn(ConversationState.IdleWarm);
  expect(replies()).toEqual([]);

  // A question asked once the card has closed does not hide the reply that was owed.
  say(4.5, 'builder', 'Hello?');
  turn(ConversationState.Running);
  say(5, 'agent', 'I did not start it: it names the wrong cause.');
  expect(replies()).toEqual([]);
  turn(ConversationState.IdleWarm);
  // Delivering the answer moves the card's own time past the reply.
  now = 6;
  store.write((ctx) => {
    updateInboxItem(ctx, card.id, { state: InboxState.Resolved });
  });
  const kept = [[at(5), 'I did not start it: it names the wrong cause.']];
  expect(replies()).toEqual(kept);

  // The row stays while its chat goes on, and shows the newest finished reply.
  say(7, 'builder', 'Remove it, then.');
  turn(ConversationState.Running);
  expect(replies()).toEqual(kept);
  say(8, 'agent', 'Removed.');
  turn(ConversationState.IdleWarm);
  expect(replies()).toEqual([[at(8), 'Removed.']]);
  close();
});
