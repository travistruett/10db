import { mintId, type PushPayload } from '@10db/contracts';
import {
  createTestStore,
  insertDevice,
  insertDraft,
  insertInboxItem,
  insertPerson,
  insertTask,
  insertWorkstream,
  keepWaiting,
  markSending,
  markSent,
  seedProject,
  sendForCard,
  setInboxRecipients,
  upsertPushSubscription,
} from '@10db/db';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ManualClock } from '../clock';
import { createEventBus, createStateStore } from '../events';
import { silentLogger } from '../log';
import { createTimerWatch } from '../stakeholders';
import { startPushSender } from './push-sender';

const closers: (() => void)[] = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
});

const HOUR_MS = 3_600_000;

describe('a question that comes back from a stakeholder', () => {
  it('pushes once per return, naming who did not answer and the task that waits', async () => {
    const clock = new ManualClock();
    const { store, close } = createTestStore(() => clock.now());
    closers.push(close);
    const bus = createEventBus();
    const state = createStateStore(store, bus);
    const project = seedProject(store, { name: 'p' });
    const person = state.write((ctx) =>
      insertPerson(ctx, {
        handle: 'dana',
        name: 'Dana',
        slack: [{ teamId: 'TA', userId: 'UA-dana', sendMode: 'auto', dailyLimit: 10 }],
      }),
    );
    const card = state.write((ctx) => {
      const task = insertTask(ctx, project.id, {
        title: 'Charge tax at checkout',
        acceptanceCriteria: ['it works'],
        areas: ['api'],
      });
      const ws = insertWorkstream(ctx, task.id, {
        first: { model: 'claude-sonnet-5-5', effort: 'medium' },
      });
      const item = insertInboxItem(ctx, {
        projectId: project.id,
        kind: 'question',
        title: 'Charge tax?',
        body: '',
        options: [],
        recommendation: null,
        category: 'product',
        urgency: 'normal',
        detail: null,
        foldKey: null,
        targets: [{ workstreamId: ws.id, sessionId: null }],
      });
      setInboxRecipients(ctx, item.id, {
        assignees: ['dana'],
        routedBy: 'rule',
        suggestion: null,
      });
      const draft = insertDraft(ctx, {
        inboxItemId: item.id,
        teamId: 'TA',
        recipients: [person.id],
        text: 'Charge tax?',
        hits: [],
      });
      markSending(ctx, draft.id, { textSha256: 'x', threadTs: null, startedAt: ctx.now });
      markSent(ctx, draft.id, {
        channelId: 'D1',
        threadTs: '1.1',
        messageTs: '1.1',
        permalink: null,
        at: ctx.now,
      });
      const device = mintId('Device');
      insertDevice(ctx, device, { label: 'phone', platform: 'ios', tokenHash: 'a'.repeat(64) });
      upsertPushSubscription(ctx, device, {
        endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
        p256dh: 'p',
        auth: 'a',
      });
      return item.id;
    });
    const pushed: PushPayload[] = [];
    const stop = startPushSender({
      bus,
      state,
      clock,
      keys: {
        read: () => Promise.resolve({ publicKey: 'pub', privateKey: 'priv' }),
        ensure: () => Promise.resolve({ publicKey: 'pub', privateKey: 'priv' }),
      },
      log: silentLogger,
      send: (_subscription, body) => {
        pushed.push(JSON.parse(body) as PushPayload);
        return Promise.resolve();
      },
    });
    closers.push(stop);
    const watch = createTimerWatch({ state, clock, log: silentLogger });
    const send = sendForCard(state.db, card);
    if (send === null) throw new Error('the card has no send');

    // Out and not yet due: nothing to push.
    clock.advance(HOUR_MS);
    await watch.tick();

    clock.advance(8 * HOUR_MS);
    await watch.tick();
    await vi.waitFor(
      () => {
        expect(pushed).toHaveLength(1);
      },
      { timeout: 20_000 },
    );
    expect(pushed[0]).toEqual({
      kind: 'question',
      headline: 'Dana didn\'t answer "Charge tax?", holding up Charge tax at checkout',
      inboxItemId: card,
    });

    // Looked at again while it is still returned: no second push.
    clock.advance(HOUR_MS);
    await watch.tick();

    // The builder keeps waiting, and it comes back again: one more push.
    state.write((ctx) => {
      keepWaiting(ctx, send.id, ctx.now);
    });
    clock.advance(9 * HOUR_MS);
    await watch.tick();
    await vi.waitFor(
      () => {
        expect(pushed).toHaveLength(2);
      },
      { timeout: 20_000 },
    );
    expect(pushed.map((p) => p.headline)).toEqual([
      'Dana didn\'t answer "Charge tax?", holding up Charge tax at checkout',
      'Dana didn\'t answer "Charge tax?", holding up Charge tax at checkout',
    ]);
  });
});
