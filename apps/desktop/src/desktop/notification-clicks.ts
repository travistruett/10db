import { onAction, sendNotification } from '@tauri-apps/plugin-notification';
import { z } from 'zod';
import { isTauri } from './tauri';

// macOS reports a click on a notification to the listener `onAction` registered before the notification was
// sent, with the notification's numeric id. So each notifier registers its listener once, at mount, and every
// send waits for it.

/** How many shown notifications a notifier remembers. */
export const REMEMBERED = 20;

/** The largest id the native side takes (an i32). */
const MAX_NOTIFICATION_ID = 2 ** 31 - 1;

/** The id after `id`, back to 1 past the largest. */
function nextNotificationId(id: number): number {
  return (id % MAX_NOTIFICATION_ID) + 1;
}

// A page load's ids start from the clock, so a banner shown before a reload, still on screen, does not carry
// an id the new load gives another target.
let nextId = (Math.floor(Date.now()) % MAX_NOTIFICATION_ID) + 1;

/** The id for the next notification, from the one sequence every notifier of the window draws on. */
export function takeNotificationId(): number {
  const id = nextId;
  nextId = nextNotificationId(id);
  return id;
}

/**
 * What the plugin reports for a click (tauri-plugin-notification 2.8 `ActionPerformed`): the action,
 * `tap` for the notification itself, and the notification as shown, whose id names what it was about.
 */
const ClickedNotification = z.object({ notification: z.object({ id: z.number() }) });

/** One notifier's click listener; `targetOf` answers what a shown notification's id is about. */
export function clickListener<Target>(targetOf: (id: number) => Target | undefined) {
  let listening: Promise<void> | null = null;
  return {
    /**
     * Registers the listener, for as long as the app is mounted; the returned function removes it. A no-op in
     * a browser.
     */
    listen(onClick: (target: Target) => void): () => void {
      if (!isTauri()) return () => undefined;
      const registered = onAction((performed) => {
        const clicked = ClickedNotification.safeParse(performed);
        if (!clicked.success) return;
        const target = targetOf(clicked.data.notification.id);
        if (target !== undefined) onClick(target);
      });
      const mine = registered.then(() => undefined);
      listening = mine;
      registered.catch((error: unknown) => {
        console.warn('10db: could not listen for notification clicks', error);
      });
      return () => {
        if (listening === mine) listening = null;
        registered.then((listener) => listener.unregister()).catch(() => undefined);
      };
    },
    /** Waits for the listener; false where none is registered, so nothing should be sent. */
    async ready(): Promise<boolean> {
      if (!isTauri() || listening === null) return false;
      await listening;
      return true;
    },
  };
}

/** A click listener that remembers the target of each notification it sends. */
export function notificationClicks<Target>() {
  let shown: readonly { readonly id: number; readonly target: Target }[] = [];
  const listener = clickListener((id) => shown.find((n) => n.id === id)?.target);
  return {
    ...listener,
    send(target: Target, words: { readonly title: string; readonly body: string }): void {
      const id = takeNotificationId();
      shown = [...shown, { id, target }].slice(-REMEMBERED);
      sendNotification({ id, title: words.title, body: words.body });
    },
  };
}
