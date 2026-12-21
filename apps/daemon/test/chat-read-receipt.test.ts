import { ConversationItemKind, EventType } from '@10db/contracts';
import { listItems } from '@10db/db';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { chatWorld, type ChatWorld } from './chat-world';

// A sent message is read once the turn starts answering, not when the answer ends: on a real store, the
// explore engine and the fake adapter.

let w: ChatWorld;
afterEach(async () => {
  await w.close();
});

describe('a chat message while the reply streams', () => {
  it('is marked delivered, and announced, at the first output of its turn', async () => {
    w = chatWorld();
    const chat = w.open();
    let release: () => void = () => undefined;
    const streaming = new Promise<void>((resolve) => {
      w.adapter.shapeBehaviour = async (turn) => {
        turn.emit({ type: 'text_delta', itemId: 'reply', offset: 0, text: 'Working on it' });
        resolve();
        await new Promise<void>((r) => {
          release = r;
        });
        return { text: 'Done.' };
      };
    });
    w.chat.send(chat.conversationId, { text: 'one', mentions: [], pictures: [] });
    await streaming;

    const sent = (): { id: string; deliveredAt: string | null } | undefined =>
      listItems(w.state.db, chat.conversationId, {}).find(
        (i) => i.kind === ConversationItemKind.Message,
      );
    // The turn is still held: nothing but its first output has happened.
    await vi.waitFor(
      () => {
        expect(sent()?.deliveredAt).not.toBeNull();
      },
      { timeout: 10_000 },
    );
    const id = sent()?.id;
    expect(
      w.events.some(
        (e) =>
          e.type === EventType.ConversationItemUpdated &&
          (e.data as { id?: string } | undefined)?.id === id,
      ),
    ).toBe(true);

    release();
    await w.engine.settled(chat.conversationId);
  });
});
