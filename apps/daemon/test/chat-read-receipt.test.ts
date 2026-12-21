import { ConversationItemKind, EventType } from '@10db/contracts';
import { listItems } from '@10db/db';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { chatWorld, type ChatWorld } from './chat-world';

// A sent message is read once the turn starts answering, not when the answer ends: on a real store, the
// explore engine and the fake adapter. A turn that began with several messages proves none of them, as
// one of them may be dropped untaken and must stay undelivered to be handed back.

let w: ChatWorld;
afterEach(async () => {
  await w.close();
});

/** Holds the first turn after its first output; the returned function lets it end. */
function holdAfterFirstOutput(): { streaming: Promise<void>; release: () => void } {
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
  return {
    streaming,
    release: () => {
      release();
    },
  };
}

const messages = (conversationId: Parameters<typeof listItems>[1]) =>
  listItems(w.state.db, conversationId, {}).filter((i) => i.kind === ConversationItemKind.Message);

describe('a chat message while the reply streams', () => {
  it('is marked delivered, and announced, at the first output of its turn', async () => {
    w = chatWorld();
    const chat = w.open();
    const turn = holdAfterFirstOutput();
    w.chat.send(chat.conversationId, { text: 'one', mentions: [], pictures: [] });
    await turn.streaming;

    // The turn is still held: nothing but its first output has happened.
    await vi.waitFor(
      () => {
        expect(messages(chat.conversationId)[0]?.deliveredAt).toEqual(expect.any(String));
      },
      { timeout: 10_000 },
    );
    const id = messages(chat.conversationId)[0]?.id;
    expect(
      w.events.some((e) => e.type === EventType.ConversationItemUpdated && e.data['id'] === id),
    ).toBe(true);

    turn.release();
    await w.engine.settled(chat.conversationId);
  });

  it('stays undelivered at the first output of a turn that began with two messages', async () => {
    w = chatWorld();
    const chat = w.open();
    // Turn 1 says nothing until released; turn 2 answers and holds.
    let endFirst: () => void = () => undefined;
    let firstHeld: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      firstHeld = resolve;
    });
    let endSecond: () => void = () => undefined;
    let secondAnswering: () => void = () => undefined;
    const answering = new Promise<void>((resolve) => {
      secondAnswering = resolve;
    });
    w.adapter.shapeBehaviour = async (turn) => {
      if (turn.number === 1) {
        firstHeld();
        await new Promise<void>((r) => {
          endFirst = r;
        });
        return {};
      }
      turn.emit({ type: 'text_delta', itemId: 'reply', offset: 0, text: 'Working on it' });
      secondAnswering();
      await new Promise<void>((r) => {
        endSecond = r;
      });
      return { text: 'Done.' };
    };
    const say = (text: string) =>
      w.chat.send(chat.conversationId, { text, mentions: [], pictures: [] });
    say('one');
    await held;
    say('two');
    say('three');
    endFirst();
    await answering;
    // The engine has the second turn's first output once its text shows in the live buffer.
    await vi.waitFor(
      () => {
        expect(JSON.stringify(w.engine.live(chat.conversationId).items)).toContain('Working on it');
      },
      { timeout: 10_000 },
    );

    const [, two, three] = messages(chat.conversationId);
    expect([two?.deliveredAt, three?.deliveredAt]).toEqual([null, null]);

    endSecond();
    await w.engine.settled(chat.conversationId);
  });
});
