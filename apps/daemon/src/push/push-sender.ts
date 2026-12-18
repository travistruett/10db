import {
  cardOfReturnedSend,
  EventType,
  InboxItemId,
  isPushServiceEndpoint,
  ORDINARY_CARD_NOTIFY_HOLD_MS,
  pushPayloadOf,
  pushPayloadOfReturned,
  triagedToBuilder,
  type DaemonEvent,
  type InboxItemDto,
  InboxKind,
  type PushPayload,
} from '@10db/contracts';
import {
  deletePushSubscriptionByEndpoint,
  getInboxItem,
  getWorkstream,
  type DbReader,
  listPushSubscriptions,
  type PushSubscriptionRow,
} from '@10db/db';
import { sendNotification, WebPushError } from 'web-push';
import type { Clock, Timer } from '../clock';
import type { EventBus, StateStore } from '../events';
import type { Logger } from '../log';
import {
  consumePendingPush,
  loadPendingPushes,
  persistPendingPush,
  PendingPushEvent,
  subscriptionIdentities,
  type PendingPush,
} from './pending-push';
import type { VapidKeyStore } from './vapid-keys';

/** Sends one encrypted payload to one subscription; rejects with the push service's status on a refusal. */
export type PushSend = (
  subscription: PushSubscriptionRow,
  payload: string,
  vapid: { readonly publicKey: string; readonly privateKey: string },
) => Promise<void>;

/** The claim a push service may use to reach whoever runs this host; it names no person. */
const VAPID_SUBJECT = 'mailto:noreply@10db.invalid';
/** Push services keep an undelivered message at most this long; a card that old is stale anyway. */
const TTL_SECONDS = 60;
/** A push service that doesn't answer is given up on, so one slow service never holds the next card's push. */
const SEND_TIMEOUT_MS = 10_000;

export const sendWebPush: PushSend = async (subscription, payload, vapid) => {
  await sendNotification(
    {
      endpoint: subscription.endpoint,
      keys: { p256dh: subscription.p256dh, auth: subscription.auth },
    },
    payload,
    {
      vapidDetails: { subject: VAPID_SUBJECT, ...vapid },
      TTL: TTL_SECONDS,
      timeout: SEND_TIMEOUT_MS,
      urgency: 'high',
    },
  );
};

/** A push service answers 404 or 410 for a subscription that is gone for good. */
/** The title of the task a card is about, as the Board shows it; null for a card that names no task. */
function taskTitleOf(db: DbReader, item: InboxItemDto): string | null {
  const target = item.targets[0];
  if (target === undefined) return null;
  try {
    return getWorkstream(db, target.workstreamId).taskTitle || null;
  } catch {
    return null;
  }
}

const GONE = new Set([404, 410]);

/**
 * Pushes each ask that opens for the builder to every subscribed phone: the daemon's own Inbox events, the
 * rule `pushPayloadOf` shares with the desktop's notification. A subscription the push service reports gone is
 * deleted; any other failure is logged without the endpoint and the next card tries again.
 */
export function startPushSender(deps: {
  readonly bus: Pick<EventBus, 'subscribe'>;
  readonly state: StateStore;
  readonly clock: Clock;
  readonly keys: VapidKeyStore;
  readonly log: Logger;
  readonly send?: PushSend;
}): () => void {
  const send = deps.send ?? sendWebPush;
  const pending = new Map<InboxItemId, PendingPush>();
  const timers = new Map<InboxItemId, Timer>();
  let active = true;

  function currentPayload(
    db: DbReader,
    item: InboxItemDto,
    event: PendingPush['event'],
  ): PushPayload | null {
    const taskTitle = taskTitleOf(db, item);
    return event === PendingPushEvent.Returned
      ? pushPayloadOfReturned(item, taskTitle)
      : pushPayloadOf(item, taskTitle);
  }

  function isCurrent(queued: PendingPush): boolean {
    return active && pending.get(queued.inboxItemId) === queued;
  }

  function discard(queued: PendingPush): boolean {
    if (!isCurrent(queued)) return false;
    deps.state.write((ctx) => {
      if (!isCurrent(queued)) return;
      consumePendingPush(ctx, queued.inboxItemId);
    });
    if (!isCurrent(queued)) return false;
    pending.delete(queued.inboxItemId);
    return true;
  }

  async function deliver(id: InboxItemId): Promise<void> {
    const queued = pending.get(id);
    if (!active || queued === undefined) return;
    let vapid: Awaited<ReturnType<VapidKeyStore['read']>>;
    try {
      vapid = await deps.keys.read();
    } catch {
      if (discard(queued)) deps.log.warn({}, 'the push key could not be read');
      return;
    }
    if (!isCurrent(queued)) return;
    if (vapid === null) {
      discard(queued);
      return;
    }

    let delivery: { payload: PushPayload; subscriptions: PushSubscriptionRow[] } | null;
    // Nothing async occurs between this final read, consuming the record and beginning dispatch.
    try {
      delivery = deps.state.write((ctx) => {
        if (!isCurrent(queued)) return null;
        const item = getInboxItem(ctx.tx, id);
        const payload = currentPayload(ctx.tx, item, queued.event);
        consumePendingPush(ctx, id);
        if (payload === null) return null;
        const identities = new Set(
          queued.subscriptions.map(
            ({ deviceId, subscriptionId }) => `${deviceId}:${subscriptionId}`,
          ),
        );
        const matching = listPushSubscriptions(ctx.tx).filter((subscription) =>
          identities.has(`${subscription.deviceId}:${subscription.id}`),
        );
        const subscriptions: PushSubscriptionRow[] = [];
        for (const subscription of matching) {
          if (isPushServiceEndpoint(subscription.endpoint)) subscriptions.push(subscription);
          else deletePushSubscriptionByEndpoint(ctx, subscription.endpoint);
        }
        return { payload, subscriptions };
      });
    } catch {
      if (discard(queued)) deps.log.warn({}, 'the pending push could not be read');
      return;
    }
    if (!isCurrent(queued)) return;
    pending.delete(id);
    if (delivery === null) return;
    const body = JSON.stringify(delivery.payload);
    await Promise.all(
      delivery.subscriptions.map(async (subscription) => {
        try {
          await send(subscription, body, vapid);
        } catch (error) {
          if (!active) return;
          if (error instanceof WebPushError && GONE.has(error.statusCode)) {
            deps.state.write((ctx) => {
              if (!active) return;
              const same = listPushSubscriptions(ctx.tx).some(
                (current) =>
                  current.id === subscription.id &&
                  current.deviceId === subscription.deviceId &&
                  current.endpoint === subscription.endpoint,
              );
              if (same) deletePushSubscriptionByEndpoint(ctx, subscription.endpoint);
            });
            return;
          }
          deps.log.warn(
            { status: error instanceof WebPushError ? error.statusCode : null },
            'a push was not delivered',
          );
        }
      }),
    );
  }

  function run(id: InboxItemId): void {
    timers.delete(id);
    deliver(id).catch(() => {
      if (active) deps.log.warn({}, 'the push sender failed');
    });
  }

  function arm(queued: PendingPush): void {
    timers.get(queued.inboxItemId)?.cancel();
    const delay = new Date(queued.dueAt).getTime() - deps.clock.now().getTime();
    if (delay <= 0) {
      run(queued.inboxItemId);
      return;
    }
    timers.set(
      queued.inboxItemId,
      deps.clock.setTimeout(() => {
        run(queued.inboxItemId);
      }, delay),
    );
  }

  function queue(id: InboxItemId, event: PendingPush['event']): void {
    if (!active) return;
    let item: InboxItemDto;
    try {
      item = getInboxItem(deps.state.db, id);
    } catch {
      return;
    }
    if (currentPayload(deps.state.db, item, event) === null) return;
    const existing = pending.get(id);
    if (existing !== undefined) {
      if (event === PendingPushEvent.Ordinary || existing.event === PendingPushEvent.Returned)
        return;
      const replacement: PendingPush = {
        ...existing,
        event,
        dueAt: deps.clock.now().toISOString(),
      };
      persistPendingPush(deps.state, replacement);
      pending.set(id, replacement);
      arm(replacement);
      return;
    }
    const subscriptions = listPushSubscriptions(deps.state.db);
    if (subscriptions.length === 0) return;
    const delay =
      event === PendingPushEvent.Returned || item.kind === InboxKind.Permission
        ? 0
        : ORDINARY_CARD_NOTIFY_HOLD_MS;
    const queued: PendingPush = {
      inboxItemId: id,
      event,
      dueAt: new Date(deps.clock.now().getTime() + delay).toISOString(),
      subscriptions: subscriptionIdentities(subscriptions),
    };
    persistPendingPush(deps.state, queued);
    pending.set(id, queued);
    arm(queued);
  }

  for (const queued of loadPendingPushes(deps.state)) {
    pending.set(queued.inboxItemId, queued);
    arm(queued);
  }

  const unsubscribe = deps.bus.subscribe((event: DaemonEvent) => {
    const opened = event.type === EventType.InboxOpened;
    const triaged = event.type === EventType.InboxTriaged && triagedToBuilder(event.data);
    const returnedCard =
      event.type === EventType.StakeholderSendChanged ? cardOfReturnedSend(event.data) : null;
    let id: InboxItemId;
    if (returnedCard !== null) {
      id = returnedCard;
    } else if (opened || triaged) {
      const parsed = InboxItemId.safeParse(event.entityId);
      if (!parsed.success) return;
      id = parsed.data;
    } else {
      return;
    }
    queue(id, returnedCard !== null ? PendingPushEvent.Returned : PendingPushEvent.Ordinary);
  });

  return () => {
    if (!active) return;
    active = false;
    unsubscribe();
    for (const timer of timers.values()) timer.cancel();
    timers.clear();
  };
}
