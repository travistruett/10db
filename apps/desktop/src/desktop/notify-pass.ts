import {
  InboxKind,
  PassCheckDetail,
  type InboxItemDto,
  type PassViewDto,
  type ProjectId,
  type TaskId,
} from '@10db/contracts';
import { sendNotification } from '@tauri-apps/plugin-notification';
import type { ShownNotification } from '../views/workbench/focus-target';
import { clickListener, REMEMBERED, takeNotificationId } from './notification-clicks';
import { canNotify } from './tauri';

// Workbench spec §4.3, design review D12: a page becoming Ready notifies "Settings is ready". Clicking
// the notification selects that page. A click that is never reported is covered by the focus fallback
// (`focus-target.ts`), which reads the notifications shown here.

export interface PassPageTarget {
  readonly projectId: ProjectId;
  readonly taskId: TaskId;
}

interface Shown extends ShownNotification {
  readonly id: number;
  readonly projectId: ProjectId;
}

let shown: Shown[] = [];
const clicks = clickListener((id) => shown.find((n) => n.id === id));

/** The ready notifications shown lately, for the focus fallback. */
export function shownPassNotifications(): readonly ShownNotification[] {
  return shown;
}

/** Marks a page's notifications acted on: the page was selected by its click or the fallback. */
export function markPassNotificationsActed(taskId: TaskId): void {
  shown = shown.map((n) => (n.taskId === taskId ? { ...n, acted: true } : n));
}

/**
 * Marks every shown notification acted on: a click on any notification, this module's or another's, answers
 * them all, so the focus that follows it selects no page.
 */
export function markAllPassNotificationsActed(): void {
  shown = shown.map((n) => ({ ...n, acted: true }));
}

/** The page a `check` item says is Ready, when its detail is a Workbench pass's; else null. */
export function readyPageOf(item: InboxItemDto): PassCheckDetail | null {
  if (item.kind !== InboxKind.Check) return null;
  const detail = PassCheckDetail.safeParse(item.detail);
  return detail.success ? detail.data : null;
}

/**
 * Registers the listener for clicks on ready notifications, for as long as the app is mounted; the
 * returned function removes it. Sends wait for the registration. A no-op in a browser.
 */
export function listenForPassClicks(onClick: (target: PassPageTarget) => void): () => void {
  return clicks.listen((target) => {
    // The click is the builder's answer to every notification on screen: the focus that follows it
    // must not take another one, a later one, as the click.
    markAllPassNotificationsActed();
    onClick({ projectId: target.projectId, taskId: target.taskId });
  });
}

/**
 * "Settings is ready" for a Ready page of `pass`, only while the window isn't focused, and only after
 * the click listener is registered.
 */
export async function notifyPassReady(
  item: InboxItemDto,
  detail: PassCheckDetail,
  pass: PassViewDto | undefined,
): Promise<void> {
  if (!(await clicks.ready())) return;
  if (document.hasFocus() || !(await canNotify())) return;
  const label = pass?.pages.find((page) => page.taskId === detail.taskId)?.label;
  const id = takeNotificationId();
  shown = [
    ...shown,
    { id, projectId: item.projectId, taskId: detail.taskId, at: Date.now(), acted: false },
  ].slice(-REMEMBERED);
  sendNotification({
    id,
    title: label === undefined ? item.title : `${label} is ready`,
    body: item.title,
  });
}
