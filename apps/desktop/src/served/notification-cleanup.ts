import { InboxItemDto, InboxItemId, pushPayloadOf, pushPayloadOfReturned } from '@10db/contracts';
import { useCallback, useEffect, useRef } from 'react';
import { z } from 'zod';
import { readJson } from '../daemon/client';
import { useInbox } from '../daemon/queries';
import { useDaemon, useDaemonStatus } from '../daemon/provider';

const NotificationData = z.object({ id: InboxItemId });
const NotificationShown = z.object({ type: z.literal('notification-shown') });

interface CurrentNotification {
  readonly tag: string;
  readonly data: unknown;
  close(): void;
}

interface NotificationRegistration {
  getNotifications(): Promise<readonly CurrentNotification[]>;
}

/** Keep only the builder's current asks and returned questions, as the sender does. */
export async function reconcileNotifications(
  registration: NotificationRegistration,
  readOpenInbox: () => Promise<readonly InboxItemDto[]>,
): Promise<void> {
  const notifications = (await registration.getNotifications()).flatMap((notification) => {
    const data = NotificationData.safeParse(notification.data);
    return data.success && notification.tag === data.data.id
      ? [{ notification, id: data.data.id }]
      : [];
  });
  if (notifications.length === 0) return;

  const open = new Set(
    (await readOpenInbox())
      .filter(
        (item) => pushPayloadOf(item, null) !== null || pushPayloadOfReturned(item, null) !== null,
      )
      .map((item) => item.id),
  );
  for (const { notification, id } of notifications) {
    if (!open.has(id)) notification.close();
  }
}

/** Keeps the phone's visible notifications in step with the authoritative open Inbox. */
export function useNotificationCleanup(): void {
  const { client } = useDaemon();
  const status = useDaemonStatus();
  const inbox = useInbox();
  const pending = useRef(false);
  const running = useRef(false);

  const reconcile = useCallback(async (): Promise<void> => {
    if (!('serviceWorker' in navigator)) return;
    const registration = await navigator.serviceWorker.getRegistration('/app/');
    if (registration === undefined) return;
    // A shared Inbox request could have started before this notification even existed.
    await reconcileNotifications(registration, async () =>
      readJson(await client.inbox.$get({ query: { state: 'OPEN' } }), z.array(InboxItemDto)),
    );
  }, [client]);

  const request = useCallback((): void => {
    pending.current = true;
    if (running.current) return;
    running.current = true;
    void (async () => {
      while (pending.current) {
        pending.current = false;
        await reconcile().catch(() => undefined);
      }
      running.current = false;
    })();
  }, [reconcile]);

  useEffect(() => {
    if (status.kind === 'connected') request();
  }, [request, status.kind]);

  useEffect(() => {
    if (inbox.dataUpdatedAt > 0) request();
  }, [inbox.dataUpdatedAt, request]);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return undefined;
    const foreground = (): void => {
      if (document.visibilityState === 'visible') request();
    };
    const shown = (event: MessageEvent): void => {
      if (NotificationShown.safeParse(event.data).success) request();
    };
    window.addEventListener('pageshow', foreground);
    document.addEventListener('visibilitychange', foreground);
    navigator.serviceWorker.addEventListener('message', shown);
    return () => {
      window.removeEventListener('pageshow', foreground);
      document.removeEventListener('visibilitychange', foreground);
      navigator.serviceWorker.removeEventListener('message', shown);
    };
  }, [request]);
}
