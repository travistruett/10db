import { ChatMode, ConversationItemKind } from '@10db/contracts';
import { getChat, insertTask, listItems, schema } from '@10db/db';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { chatWorld, type ChatWorld } from '../../test/chat-world';
import { silentLogger } from '../log';
import { finishSeals } from './finish-seals';

let w: ChatWorld;
afterEach(async () => {
  await w.close();
});

describe('finishSeals', () => {
  it('leaves a handed-over chat the builder reopened open at the next start', async () => {
    w = chatWorld();
    const chat = w.open();
    w.state.write((ctx) => {
      const task = insertTask(ctx, w.project.id, {
        title: 'Take it over',
        acceptanceCriteria: ['It is done'],
        areas: ['api'],
      });
      // As an earlier build's Do It left a handed-over chat.
      ctx.tx
        .update(schema.chats)
        .set({ mode: ChatMode.HandsOn, taskId: task.id })
        .where(eq(schema.chats.id, chat.id))
        .run();
    });
    const start = () =>
      finishSeals({
        state: w.state,
        engine: w.engine,
        chat: w.chat,
        tasks: { start: () => undefined },
        logger: silentLogger,
      });
    const tab = () => getChat(w.store.db, chat.id).tabPosition;

    await start();
    expect(tab()).toBeNull();
    await w.chat.patch(chat.id, { tabPosition: 0 });
    await start();

    expect(tab()).toBe(0);
    const { conversationId } = getChat(w.store.db, chat.id);
    expect(
      listItems(w.store.db, conversationId).filter((i) => i.kind === ConversationItemKind.Notice),
    ).toHaveLength(1);
  });
});
