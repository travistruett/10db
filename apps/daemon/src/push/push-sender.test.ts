import { EventType, InboxKind, InboxState, mintId, type PushPayload } from '@10db/contracts';
import {
  createTestStore,
  insertDevice,
  insertDraft,
  insertInboxItem,
  insertPerson,
  listAppSettings,
  listPushSubscriptions,
  markReturned,
  markSending,
  markSent,
  revokeDevice,
  seedProject,
  setAppSetting,
  setInboxRecipients,
  updateInboxItem,
  upsertPushSubscription,
} from '@10db/db';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebPushError } from 'web-push';
import { ManualClock } from '../clock';
import { createEventBus, createStateStore } from '../events';
import { silentLogger } from '../log';
import { startPushSender } from './push-sender';

const closers: (() => void)[] = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
});

function setup(kind: 'question' | 'permission' = InboxKind.Question) {
  const clock = new ManualClock();
  const { store, close } = createTestStore(() => clock.now());
  closers.push(close);
  const bus = createEventBus();
  const state = createStateStore(store, bus);
  const project = seedProject(store, { name: 'p' });
  const card = state.write((ctx) =>
    insertInboxItem(ctx, {
      projectId: project.id,
      kind,
      title: 'Decide',
      body: '',
      options: [],
      recommendation: null,
      category: 'product',
      urgency: 'normal',
      detail: null,
      foldKey: null,
      targets: [],
    }),
  );
  const deviceId = mintId('Device');
  state.write((ctx) => {
    insertDevice(ctx, deviceId, { label: 'phone', platform: 'ios', tokenHash: 'a'.repeat(64) });
    upsertPushSubscription(ctx, deviceId, {
      endpoint: 'https://fcm.googleapis.com/fcm/send/one',
      p256dh: 'p',
      auth: 'a',
    });
  });
  const opened = {
    seq: 1,
    at: state.now(),
    type: EventType.InboxOpened,
    entityType: 'inbox',
    entityId: card.id,
    data: {},
  };
  return { clock, bus, state, card, deviceId, opened };
}

function sendCardToStakeholder(h: ReturnType<typeof setup>) {
  return h.state.write((ctx) => {
    const person = insertPerson(ctx, {
      handle: 'dana',
      name: 'Dana',
      slack: [{ teamId: 'TA', userId: 'UA-dana', sendMode: 'auto', dailyLimit: 10 }],
    });
    const draft = insertDraft(ctx, {
      inboxItemId: h.card.id,
      teamId: 'TA',
      recipients: [person.id],
      text: 'Decide',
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
    return draft.id;
  });
}

describe('the durable phone push queue', () => {
  it('keeps the first deadline for a repeated card and drops it when resolved before due', async () => {
    const h = setup();
    const sent: PushPayload[] = [];
    const stop = startPushSender({
      bus: h.bus,
      state: h.state,
      clock: h.clock,
      keys: {
        read: () => Promise.resolve({ publicKey: 'pub', privateKey: 'priv' }),
        ensure: () => Promise.resolve({ publicKey: 'pub', privateKey: 'priv' }),
      },
      log: silentLogger,
      send: (_subscription, body) => {
        sent.push(JSON.parse(body) as PushPayload);
        return Promise.resolve();
      },
    });
    closers.push(stop);

    const { opened } = h;
    h.bus.publish([opened]);
    h.clock.advance(2 * 60_000);
    h.bus.publish([opened]);
    expect(listAppSettings(h.state.db, 'push.pending.')).toHaveLength(1);
    h.state.write((ctx) => updateInboxItem(ctx, h.card.id, { state: InboxState.Resolved }));
    h.clock.advance(2 * 60_000);
    await vi.waitFor(
      () => {
        expect(listAppSettings(h.state.db, 'push.pending.')).toHaveLength(0);
      },
      { timeout: 20_000 },
    );
    expect(sent).toEqual([]);
  });

  it('does not turn a stale return event into an ordinary push', async () => {
    const h = setup();
    const sent: PushPayload[] = [];
    const stop = startPushSender({
      bus: h.bus,
      state: h.state,
      clock: h.clock,
      keys: {
        read: () => Promise.resolve({ publicKey: 'pub', privateKey: 'priv' }),
        ensure: () => Promise.resolve({ publicKey: 'pub', privateKey: 'priv' }),
      },
      log: silentLogger,
      send: (_subscription, body) => {
        sent.push(JSON.parse(body) as PushPayload);
        return Promise.resolve();
      },
    });
    closers.push(stop);
    h.bus.publish([
      {
        seq: 2,
        at: h.state.now(),
        type: EventType.StakeholderSendChanged,
        entityType: 'stakeholder_send',
        entityId: 'send',
        data: { returned: true, inboxItemId: h.card.id },
      },
    ]);

    await Promise.resolve();
    expect(sent).toEqual([]);
    expect(listAppSettings(h.state.db, 'push.pending.')).toHaveLength(0);
  });

  it('replaces an ordinary key wait with the real returned event', async () => {
    const h = setup();
    const keyReads: ((value: { publicKey: string; privateKey: string }) => void)[] = [];
    const sent: PushPayload[] = [];
    const stop = startPushSender({
      bus: h.bus,
      state: h.state,
      clock: h.clock,
      keys: {
        read: () =>
          new Promise((resolve) => {
            keyReads.push(resolve);
          }),
        ensure: () => Promise.resolve({ publicKey: 'pub', privateKey: 'priv' }),
      },
      log: silentLogger,
      send: (_subscription, body) => {
        sent.push(JSON.parse(body) as PushPayload);
        return Promise.resolve();
      },
    });
    closers.push(stop);
    h.bus.publish([h.opened]);
    const sendId = sendCardToStakeholder(h);
    h.clock.advance(4 * 60_000);
    await vi.waitFor(
      () => {
        expect(keyReads).toHaveLength(1);
      },
      { timeout: 20_000 },
    );
    h.state.write((ctx) => {
      markReturned(ctx, sendId, 'timer');
    });
    await vi.waitFor(
      () => {
        expect(keyReads).toHaveLength(2);
      },
      { timeout: 20_000 },
    );

    keyReads[1]?.({ publicKey: 'pub', privateKey: 'priv' });
    await vi.waitFor(
      () => {
        expect(sent).toHaveLength(1);
      },
      { timeout: 20_000 },
    );
    expect(sent[0]?.headline).toContain("didn't answer");
    keyReads[0]?.({ publicKey: 'pub', privateKey: 'priv' });
    await Promise.resolve();
    expect(sent).toHaveLength(1);
  });

  it('does not change a restored ordinary notice into a returned payload', async () => {
    const h = setup();
    const first = startPushSender({
      bus: h.bus,
      state: h.state,
      clock: h.clock,
      keys: {
        read: () => Promise.resolve({ publicKey: 'pub', privateKey: 'priv' }),
        ensure: () => Promise.resolve({ publicKey: 'pub', privateKey: 'priv' }),
      },
      log: silentLogger,
      send: () => Promise.resolve(),
    });
    h.bus.publish([h.opened]);
    first();
    const sendId = sendCardToStakeholder(h);
    h.state.write((ctx) => {
      markReturned(ctx, sendId, 'timer');
    });
    const sent: PushPayload[] = [];
    const second = startPushSender({
      bus: h.bus,
      state: h.state,
      clock: h.clock,
      keys: {
        read: () => Promise.resolve({ publicKey: 'pub', privateKey: 'priv' }),
        ensure: () => Promise.resolve({ publicKey: 'pub', privateKey: 'priv' }),
      },
      log: silentLogger,
      send: (_subscription, body) => {
        sent.push(JSON.parse(body) as PushPayload);
        return Promise.resolve();
      },
    });
    closers.push(second);
    h.clock.advance(4 * 60_000);
    await vi.waitFor(
      () => {
        expect(listAppSettings(h.state.db, 'push.pending.')).toHaveLength(0);
      },
      { timeout: 20_000 },
    );
    expect(sent).toEqual([]);
  });

  it('restores the original deadline and sends only to still-current captured subscriptions', async () => {
    const h = setup();
    const secondOriginal = mintId('Device');
    h.state.write((ctx) => {
      insertDevice(ctx, secondOriginal, {
        label: 'second',
        platform: 'ios',
        tokenHash: 'c'.repeat(64),
      });
      upsertPushSubscription(ctx, secondOriginal, {
        endpoint: 'https://fcm.googleapis.com/fcm/send/two',
        p256dh: 'p2',
        auth: 'a2',
      });
    });
    const first = startPushSender({
      bus: h.bus,
      state: h.state,
      clock: h.clock,
      keys: {
        read: () => Promise.resolve({ publicKey: 'pub', privateKey: 'priv' }),
        ensure: () => Promise.resolve({ publicKey: 'pub', privateKey: 'priv' }),
      },
      log: silentLogger,
      send: () => Promise.resolve(),
    });
    h.bus.publish([h.opened]);
    h.clock.advance(3 * 60_000);
    first();

    const sent: string[] = [];
    const second = startPushSender({
      bus: h.bus,
      state: h.state,
      clock: h.clock,
      keys: {
        read: () => Promise.resolve({ publicKey: 'pub', privateKey: 'priv' }),
        ensure: () => Promise.resolve({ publicKey: 'pub', privateKey: 'priv' }),
      },
      log: silentLogger,
      send: (subscription) => {
        sent.push(subscription.endpoint);
        return Promise.resolve();
      },
    });
    closers.push(second);
    h.state.write((ctx) => {
      revokeDevice(ctx, h.deviceId);
      const added = mintId('Device');
      insertDevice(ctx, added, { label: 'new', platform: 'ios', tokenHash: 'b'.repeat(64) });
      upsertPushSubscription(ctx, added, {
        endpoint: 'https://fcm.googleapis.com/fcm/send/new',
        p256dh: 'p3',
        auth: 'a3',
      });
    });
    h.clock.advance(60_000);
    await vi.waitFor(
      () => {
        expect(sent).toEqual(['https://fcm.googleapis.com/fcm/send/two']);
      },
      { timeout: 20_000 },
    );
  });

  it.each([
    [
      'recipient',
      (h: ReturnType<typeof setup>) => {
        h.state.write((ctx) => {
          setInboxRecipients(ctx, h.card.id, {
            assignees: ['someone-else'],
            routedBy: 'rule',
            suggestion: null,
          });
          updateInboxItem(ctx, h.card.id, { detail: { decider: 'stakeholder' } });
        });
      },
    ],
    [
      'state',
      (h: ReturnType<typeof setup>) => {
        h.state.write((ctx) => updateInboxItem(ctx, h.card.id, { state: InboxState.Resolved }));
      },
    ],
  ] as const)('rechecks a changed %s after key access', async (_name, change) => {
    const h = setup(InboxKind.Permission);
    let releaseKeys: ((value: { publicKey: string; privateKey: string }) => void) | undefined;
    const keyRead = new Promise<{ publicKey: string; privateKey: string }>((resolve) => {
      releaseKeys = resolve;
    });
    const sent: string[] = [];
    const stop = startPushSender({
      bus: h.bus,
      state: h.state,
      clock: h.clock,
      keys: { read: () => keyRead, ensure: () => keyRead },
      log: silentLogger,
      send: (subscription) => {
        sent.push(subscription.endpoint);
        return Promise.resolve();
      },
    });
    h.bus.publish([h.opened]);
    await vi.waitFor(
      () => {
        expect(releaseKeys).toBeDefined();
      },
      { timeout: 20_000 },
    );
    change(h);
    releaseKeys?.({ publicKey: 'pub', privateKey: 'priv' });
    await vi.waitFor(
      () => {
        expect(listAppSettings(h.state.db, 'push.pending.')).toHaveLength(0);
      },
      { timeout: 20_000 },
    );

    expect(sent).toEqual([]);
    stop();
  });

  it('leaves an in-flight record untouched when stopped during key access', async () => {
    const h = setup(InboxKind.Permission);
    let releaseKeys: ((value: { publicKey: string; privateKey: string }) => void) | undefined;
    const keyRead = new Promise<{ publicKey: string; privateKey: string }>((resolve) => {
      releaseKeys = resolve;
    });
    const sent: string[] = [];
    const stop = startPushSender({
      bus: h.bus,
      state: h.state,
      clock: h.clock,
      keys: { read: () => keyRead, ensure: () => keyRead },
      log: silentLogger,
      send: (subscription) => {
        sent.push(subscription.endpoint);
        return Promise.resolve();
      },
    });
    h.bus.publish([h.opened]);
    await vi.waitFor(
      () => {
        expect(releaseKeys).toBeDefined();
      },
      { timeout: 20_000 },
    );
    stop();
    releaseKeys?.({ publicKey: 'pub', privateKey: 'priv' });
    await Promise.resolve();
    await Promise.resolve();

    expect(sent).toEqual([]);
    expect(listAppSettings(h.state.db, 'push.pending.')).toHaveLength(1);
  });

  it('does not delete a subscription when a stopped send later reports it gone', async () => {
    const h = setup(InboxKind.Permission);
    let rejectSend: ((reason: unknown) => void) | undefined;
    const sending = new Promise<void>((_resolve, reject) => {
      rejectSend = reject;
    });
    const send = vi.fn(() => sending);
    const stop = startPushSender({
      bus: h.bus,
      state: h.state,
      clock: h.clock,
      keys: {
        read: () => Promise.resolve({ publicKey: 'pub', privateKey: 'priv' }),
        ensure: () => Promise.resolve({ publicKey: 'pub', privateKey: 'priv' }),
      },
      log: silentLogger,
      send,
    });
    h.bus.publish([h.opened]);
    await vi.waitFor(
      () => {
        expect(send).toHaveBeenCalledOnce();
      },
      { timeout: 20_000 },
    );
    stop();
    rejectSend?.(Object.assign(new WebPushError('gone'), { statusCode: 410 }));
    await Promise.resolve();
    await Promise.resolve();

    expect(listPushSubscriptions(h.state.db)).toHaveLength(1);
  });

  it('discards the current record when key access fails', async () => {
    const h = setup(InboxKind.Permission);
    const stop = startPushSender({
      bus: h.bus,
      state: h.state,
      clock: h.clock,
      keys: {
        read: () => Promise.reject(new Error('offline')),
        ensure: () => Promise.reject(new Error('offline')),
      },
      log: silentLogger,
      send: () => Promise.resolve(),
    });
    closers.push(stop);
    h.bus.publish([h.opened]);

    await vi.waitFor(
      () => {
        expect(listAppSettings(h.state.db, 'push.pending.')).toHaveLength(0);
      },
      { timeout: 20_000 },
    );
  });

  it('discards a durable record whose card no longer exists', async () => {
    const h = setup();
    const missing = mintId('InboxItem');
    const subscription = listPushSubscriptions(h.state.db)[0];
    if (subscription === undefined) throw new Error('the test has no subscription');
    h.state.write((ctx) => {
      setAppSetting(ctx, `push.pending.${missing}`, {
        inboxItemId: missing,
        event: 'ordinary',
        dueAt: h.clock.now().toISOString(),
        subscriptions: [{ deviceId: subscription.deviceId, subscriptionId: subscription.id }],
      });
    });
    const stop = startPushSender({
      bus: h.bus,
      state: h.state,
      clock: h.clock,
      keys: {
        read: () => Promise.resolve({ publicKey: 'pub', privateKey: 'priv' }),
        ensure: () => Promise.resolve({ publicKey: 'pub', privateKey: 'priv' }),
      },
      log: silentLogger,
      send: () => Promise.resolve(),
    });
    closers.push(stop);

    await vi.waitFor(
      () => {
        expect(listAppSettings(h.state.db, 'push.pending.')).toHaveLength(0);
      },
      { timeout: 20_000 },
    );
  });

  it('does not delete an endpoint reassigned while its earlier send was in flight', async () => {
    const h = setup(InboxKind.Permission);
    let rejectSend: ((reason: unknown) => void) | undefined;
    const sending = new Promise<void>((_resolve, reject) => {
      rejectSend = reject;
    });
    const send = vi.fn(() => sending);
    const stop = startPushSender({
      bus: h.bus,
      state: h.state,
      clock: h.clock,
      keys: {
        read: () => Promise.resolve({ publicKey: 'pub', privateKey: 'priv' }),
        ensure: () => Promise.resolve({ publicKey: 'pub', privateKey: 'priv' }),
      },
      log: silentLogger,
      send,
    });
    closers.push(stop);
    h.bus.publish([h.opened]);
    await vi.waitFor(
      () => {
        expect(send).toHaveBeenCalledOnce();
      },
      { timeout: 20_000 },
    );
    const replacement = mintId('Device');
    h.state.write((ctx) => {
      insertDevice(ctx, replacement, {
        label: 'replacement',
        platform: 'ios',
        tokenHash: 'd'.repeat(64),
      });
      upsertPushSubscription(ctx, replacement, {
        endpoint: 'https://fcm.googleapis.com/fcm/send/one',
        p256dh: 'new-p',
        auth: 'new-a',
      });
    });
    rejectSend?.(Object.assign(new WebPushError('gone'), { statusCode: 410 }));
    await vi.waitFor(
      () => {
        expect(listPushSubscriptions(h.state.db)[0]?.deviceId).toBe(replacement);
      },
      { timeout: 20_000 },
    );
  });
});
