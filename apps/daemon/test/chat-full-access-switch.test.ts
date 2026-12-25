import { Answerer } from '@10db/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { chatWorld, type ChatWorld } from './chat-world';

// Full access switched during a turn is stored at once and takes effect with the next turn, on a real store,
// the explore engine and the fake adapter.

let w: ChatWorld;
afterEach(async () => {
  await w.close();
});

describe('Full access switched during a turn', () => {
  it('leaves the running turn as it was and opens the next turn with the last choice', async () => {
    w = chatWorld();
    const chat = w.open();
    let release: () => void = () => undefined;
    const started = new Promise<void>((resolve) => {
      w.adapter.shapeBehaviour = async () => {
        resolve();
        await new Promise<void>((r) => {
          release = r;
        });
        w.adapter.shapeBehaviour = () => Promise.resolve({ text: 'Done.' });
        return { text: 'Understood.' };
      };
    });
    w.chat.send(chat.conversationId, { text: 'one', mentions: [], pictures: [] }, Answerer.Builder);
    await started;
    expect(w.engine.openLaunch(chat.conversationId)?.fullAccess ?? false).toBe(false);

    const on = await w.chat.patch(chat.id, { fullAccess: true });
    expect(on.fullAccess).toBe(true);
    expect(on.fullAccessPending).toBe(true);
    // The session that runs the turn is the one it opened with.
    expect(w.engine.openLaunch(chat.conversationId)?.fullAccess ?? false).toBe(false);

    // Back to what the running turn has: nothing waits. Then on again.
    expect((await w.chat.patch(chat.id, { fullAccess: false })).fullAccessPending).toBe(false);
    expect((await w.chat.patch(chat.id, { fullAccess: true })).fullAccessPending).toBe(true);

    // The next message, queued behind the running turn, starts the turn that has the new access.
    w.chat.send(chat.conversationId, { text: 'two', mentions: [], pictures: [] }, Answerer.Builder);
    release();
    await w.engine.settled(chat.conversationId);
    expect(w.chat.get(chat.id).fullAccessPending).toBe(false);
    expect(w.engine.openLaunch(chat.conversationId)?.fullAccess).toBe(true);
    // The queued turn began as any turn does, so a reading chat now works Here.
    expect(w.chat.get(chat.id).work?.place).toBe('here');
  });

  it('leaves a turn that is still starting with the access it was given', async () => {
    w = chatWorld();
    const chat = w.open();
    // The turn is `starting` the moment the message is sent: its session is not launched yet.
    w.chat.send(chat.conversationId, { text: 'one', mentions: [], pictures: [] }, Answerer.Builder);
    expect(w.engine.openLaunch(chat.conversationId)).toBeNull();

    const on = await w.chat.patch(chat.id, { fullAccess: true });
    expect(on.fullAccess).toBe(true);
    expect(on.fullAccessPending).toBe(true);

    await w.engine.settled(chat.conversationId);
    // The turn that was starting ran sandboxed; the switch waits for the next message.
    expect(w.engine.openLaunch(chat.conversationId)?.fullAccess ?? false).toBe(false);
    expect(w.chat.get(chat.id).fullAccessPending).toBe(true);

    w.chat.send(chat.conversationId, { text: 'two', mentions: [], pictures: [] }, Answerer.Builder);
    await w.engine.settled(chat.conversationId);
    expect(w.engine.openLaunch(chat.conversationId)?.fullAccess).toBe(true);
    expect(w.chat.get(chat.id).fullAccessPending).toBe(false);
  });
});
