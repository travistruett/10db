import {
  DeviceId,
  InboxItemId,
  PushSubscriptionId,
  type InboxItemId as InboxId,
} from '@10db/contracts';
import {
  deleteAppSetting,
  listAppSettings,
  setAppSetting,
  type PushSubscriptionRow,
  type WriteContext,
} from '@10db/db';
import { z } from 'zod';
import type { StateStore } from '../events';

const SETTING_PREFIX = 'push.pending.';

const SubscriptionIdentity = z.strictObject({
  deviceId: DeviceId,
  subscriptionId: PushSubscriptionId,
});

export const PendingPushEvent = {
  Ordinary: 'ordinary',
  Returned: 'returned',
} as const;

const PendingPush = z.strictObject({
  inboxItemId: InboxItemId,
  event: z.enum(PendingPushEvent),
  dueAt: z.iso.datetime(),
  subscriptions: z.array(SubscriptionIdentity).min(1),
});
export type PendingPush = z.infer<typeof PendingPush>;

const settingKey = (id: InboxId): string => `${SETTING_PREFIX}${id}`;

/** Restores valid pending pushes and removes app settings that cannot be trusted as queue records. */
export function loadPendingPushes(state: StateStore): readonly PendingPush[] {
  const pending: PendingPush[] = [];
  const invalid: string[] = [];
  for (const { key, value } of listAppSettings(state.db, SETTING_PREFIX)) {
    const parsed = PendingPush.safeParse(value);
    if (!parsed.success || key !== settingKey(parsed.data.inboxItemId)) {
      invalid.push(key);
      continue;
    }
    pending.push(parsed.data);
  }
  if (invalid.length > 0) {
    state.write((ctx) => {
      for (const key of invalid) deleteAppSetting(ctx, key);
    });
  }
  return pending;
}

export function persistPendingPush(state: StateStore, pending: PendingPush): void {
  state.write((ctx) => {
    setAppSetting(ctx, settingKey(pending.inboxItemId), {
      inboxItemId: pending.inboxItemId,
      event: pending.event,
      dueAt: pending.dueAt,
      subscriptions: pending.subscriptions.map(({ deviceId, subscriptionId }) => ({
        deviceId,
        subscriptionId,
      })),
    });
  });
}

export function consumePendingPush(ctx: WriteContext, id: InboxId): void {
  deleteAppSetting(ctx, settingKey(id));
}

export function subscriptionIdentities(
  subscriptions: readonly PushSubscriptionRow[],
): PendingPush['subscriptions'] {
  return subscriptions.map(({ id, deviceId }) => ({ deviceId, subscriptionId: id }));
}
