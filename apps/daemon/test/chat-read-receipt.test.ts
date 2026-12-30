import {
  Answerer,
  AccountKind,
  ConversationItemKind,
  ConversationState,
  EventType,
} from '@10db/contracts';
import { getConversation, listItems } from '@10db/db';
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
    w.chat.send(chat.conversationId, { text: 'one', mentions: [], pictures: [] }, Answerer.Builder);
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
      w.chat.send(chat.conversationId, { text, mentions: [], pictures: [] }, Answerer.Builder);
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

describe('Send Now on a message the running step has not read', () => {
  it('stops the step and answers the message in the next turn', async () => {
    w = chatWorld();
    const chat = w.open();
    const answered: string[] = [];
    let stepRuns: () => void = () => undefined;
    const running = new Promise<void>((resolve) => {
      stepRuns = resolve;
    });
    w.adapter.shapeBehaviour = async (turn) => {
      if (turn.number > 1) {
        answered.push(turn.message);
        return { text: 'Read it.' };
      }
      turn.emit({ type: 'text_delta', itemId: 'reply', offset: 0, text: 'Working on it' });
      stepRuns();
      // A step nothing but an interrupt ends.
      await new Promise<void>((resolve) => {
        turn.signal.addEventListener('abort', () => {
          resolve();
        });
      });
      return {};
    };
    const say = (text: string) =>
      w.chat.send(chat.conversationId, { text, mentions: [], pictures: [] }, Answerer.Builder);
    say('one');
    await running;
    // The button shows once the turn runs.
    await vi.waitFor(
      () => {
        expect(w.engine.view(chat.conversationId).state).toBe(ConversationState.Running);
      },
      { timeout: 10_000 },
    );
    say('two');

    w.chat.sendNow(chat.conversationId, Answerer.Builder);
    await w.engine.settled(chat.conversationId);

    // The fake answers an interrupt with no receipt, so a second copy may follow, as at-least-once delivery allows.
    expect(answered[0]).toContain('two');
    expect(messages(chat.conversationId).map((m) => m.deliveredAt)).toEqual([
      expect.any(String),
      expect.any(String),
    ]);
    // Nothing waits now, so another press has nothing to stop.
    expect(() => {
      w.chat.sendNow(chat.conversationId, Answerer.Builder);
    }).toThrow('Nothing waits under Send now');
  });
});

describe('Send Now before the turn has answered anything', () => {
  it('leaves the message the turn began with to be answered', async () => {
    w = chatWorld();
    const chat = w.open();
    let answer: () => void = () => undefined;
    let stopped = false;
    w.adapter.shapeBehaviour = async (turn) => {
      turn.signal.addEventListener('abort', () => {
        stopped = true;
      });
      await new Promise<void>((resolve) => {
        answer = resolve;
      });
      return { text: 'Answered.' };
    };
    w.chat.send(chat.conversationId, { text: 'one', mentions: [], pictures: [] }, Answerer.Builder);
    await vi.waitFor(
      () => {
        expect(w.engine.view(chat.conversationId).state).toBe(ConversationState.Running);
      },
      { timeout: 10_000 },
    );

    w.chat.sendNow(chat.conversationId, Answerer.Builder);
    expect(w.engine.view(chat.conversationId).state).toBe(ConversationState.Running);
    answer();
    await w.engine.settled(chat.conversationId);

    expect(stopped).toBe(false);
    expect(JSON.stringify(listItems(w.state.db, chat.conversationId, {}))).toContain('Answered.');
  });
});

describe('a chat message a crash cut off before it was seen taken', () => {
  it('is delivered at the next start when the agent’s own thread holds it, not handed back', async () => {
    const crashed = chatWorld();
    crashed.launchOn(AccountKind.CodexSignin);
    const chat = crashed.open();
    const running = new Promise<void>((resolve) => {
      // The turn says nothing and never ends, as one the daemon died under.
      crashed.adapter.shapeBehaviour = () => {
        resolve();
        return new Promise(() => undefined);
      };
    });
    crashed.chat.send(
      chat.conversationId,
      { text: 'one', mentions: [], pictures: [] },
      Answerer.Builder,
    );
    await running;
    // Codex has named its thread; the daemon dies with the turn still unanswered.
    await vi.waitFor(
      () => {
        expect(
          getConversation(crashed.state.db, chat.conversationId).providerSessionId,
        ).not.toBeNull();
      },
      { timeout: 10_000 },
    );

    w = chatWorld({ over: crashed });
    // The thread can be read, as a Codex account's can; the world's project row stays on its Claude plan.
    w.launchOn(AccountKind.CodexSignin);
    w.adapter.capabilityOverrides = { readBack: true };
    w.adapter.readBack = (spec) => Promise.resolve(spec.wanted);
    await w.engine.recover();

    expect(messages(chat.conversationId)[0]?.deliveredAt).toEqual(expect.any(String));
    expect(w.adapter.reads.map((read) => read.cwd)).toEqual(['/repo']);
    await crashed.close();
  });
});
