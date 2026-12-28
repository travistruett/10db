import type { ChatId, InboxItemDto, ProjectId } from '@10db/contracts';
import { notificationClicks } from './notification-clicks';
import { markAllPassNotificationsActed } from './notify-pass';
import { canNotify } from './tauri';

// Sessions UI spec §5.7: a chat's reply and a chat's card each raise one notification while the window is
// not focused, and a click opens the tab.

export interface ChatTarget {
  readonly chatId: ChatId;
  readonly projectId: ProjectId;
}

const clicks = notificationClicks<ChatTarget>();

/**
 * Registers the listener for clicks on a chat's notifications, for as long as the app is mounted; the
 * returned function removes it. A no-op in a browser.
 */
export function listenForChatClicks(onClick: (target: ChatTarget) => void): () => void {
  return clicks.listen((target) => {
    markAllPassNotificationsActed();
    onClick({ chatId: target.chatId, projectId: target.projectId });
  });
}

async function send(target: ChatTarget, title: string, body: string): Promise<void> {
  if (!(await clicks.ready())) return;
  if (document.hasFocus() || !(await canNotify())) return;
  clicks.send(target, { title, body });
}

/** "{title} replied", with the reply's first line; nothing while the window has focus. */
export async function notifyChatReplied(
  target: ChatTarget,
  title: string,
  firstLine: string,
): Promise<void> {
  await send(target, `${title} replied`, firstLine);
}

/** "{title} needs you" for the card a chat raised; the one notification that card raises. */
export async function notifyChatCard(
  target: ChatTarget,
  title: string,
  item: InboxItemDto,
): Promise<void> {
  await send(target, `${title} needs you`, item.title);
}

/** A reply's first line: its first non-empty line, cut to a notification's width. */
export function firstLineOf(text: string): string {
  const line = text.split('\n').find((l) => l.trim() !== '') ?? '';
  return line.trim().slice(0, 140);
}
