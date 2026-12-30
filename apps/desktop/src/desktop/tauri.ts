import { clipText, InboxKind, type InboxItemDto } from '@10db/contracts';
import { Channel, invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from '@tauri-apps/plugin-notification';
import { openUrl } from '@tauri-apps/plugin-opener';
import { z } from 'zod';
import { confirmWebLink } from '../conversation/link-confirm';
import { mcpReview } from '../views/inbox/mcp-approval';

export interface TrayCounts {
  readonly lanes: number;
  readonly inbox: number;
  readonly keepAwake: boolean;
}

/** The start of a Mark Up Page window's label (`LABEL_PREFIX` in `src-tauri/src/preview.rs`). */
const PREVIEW_LABEL_PREFIX = 'preview-';

/** The label Tauri gives the window this page runs in; null when it names none. */
function windowLabel(internals: unknown): string | null {
  const metadata: unknown =
    typeof internals === 'object' && internals !== null
      ? Reflect.get(internals, 'metadata')
      : undefined;
  const current: unknown =
    typeof metadata === 'object' && metadata !== null
      ? Reflect.get(metadata, 'currentWindow')
      : undefined;
  const label: unknown =
    typeof current === 'object' && current !== null ? Reflect.get(current, 'label') : undefined;
  return typeof label === 'string' ? label : null;
}

/**
 * True inside 10db's own window; false in a plain browser (Vite dev, Playwright, tests) and in a Mark Up
 * Page window. That one is a Tauri webview too, but it shows a project's page, which may be 10db's own dev
 * UI, and it may call none of the shell's commands: that UI connects as a browser tab does, by the
 * connection handed in its address.
 */
export function isTauri(): boolean {
  if (!('__TAURI_INTERNALS__' in window)) return false;
  const label = windowLabel(Reflect.get(window, '__TAURI_INTERNALS__'));
  return !label?.startsWith(PREVIEW_LABEL_PREFIX);
}

/**
 * Opens a web page in the default browser, for the desktop app, whose webview follows no
 * `target="_blank"` link. The capability allows only `https://github.com/*` and
 * `https://artificialanalysis.ai/*`, whose credit beside its scores links its site, the System Settings pane of Developer Tools (the Gatekeeper card's link), and Slack's own pages (`api.slack.com`,
 * and a question's thread on the workspace's `slack.com` address), and `https://linear.app/*` (a task's issue), besides the sign-in pages
 * `openSignInPage` opens and the loopback pages `openAppPageLater` opens through the shell's own command.
 */
export function openInBrowser(url: string): Promise<void> {
  return openUrl(url);
}

/** Thrown when a link from agent text is not an `https:` address with a host and no user name. */
export class WebLinkRefusedError extends Error {
  override readonly name = 'WebLinkRefusedError';
}

/**
 * Opens a link from agent text, any `https:` address, once the builder confirms the host the
 * address names (never the link's text). In the desktop app the shell's `open_web_link` parses it
 * again and asks natively, so a script in the webview cannot open it unasked; a plain browser asks
 * through `LinkConfirmHost`. Rejects with `WebLinkRefusedError` before asking for anything else.
 */
export async function openWebLink(url: string): Promise<void> {
  const link = URL.parse(url);
  if (link?.protocol !== 'https:' || link.hostname === '') {
    throw new WebLinkRefusedError(`${url} is not an https address`);
  }
  if (link.username !== '' || link.password !== '') {
    throw new WebLinkRefusedError(`${url} carries a user name or password`);
  }
  if (isTauri()) {
    await invoke('open_web_link', { url });
    return;
  }
  if (!(await confirmWebLink(link.hostname, link.href))) return;
  const opened = window.open(link.href, '_blank');
  if (opened === null) throw new Error('the browser blocked the page');
  opened.opener = null;
}

/** Thrown when a page address is not the selected project's own loopback app address. */
export class AppPageRefusedError extends Error {
  override readonly name = 'AppPageRefusedError';
}

const LOOPBACK_HOSTNAMES: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * The address to open for `route` on the project's app, or a refusal. The shell's
 * `open_app_page` command refuses anything but a loopback address, so this check is what holds
 * a window to one project's address: the app address must be a loopback `http(s)` origin, and
 * the address opened must have exactly that origin. Throws `AppPageRefusedError`.
 */
export function appPageUrl(appUrl: string, route: string): string {
  const app = URL.parse(appUrl);
  if (app === null || (app.protocol !== 'http:' && app.protocol !== 'https:')) {
    throw new AppPageRefusedError(`${appUrl} is not an http address`);
  }
  if (!LOOPBACK_HOSTNAMES.has(app.hostname) && !app.hostname.endsWith('.localhost')) {
    throw new AppPageRefusedError(`${app.origin} is not a loopback address`);
  }
  const page = route.startsWith('/') ? URL.parse(route, app.origin) : null;
  if (page?.origin !== app.origin) {
    throw new AppPageRefusedError(`${route} is not a page of ${app.origin}`);
  }
  return page.href;
}

/**
 * Opens a page of an app whose address the daemon answers only after a wait (a copy's app being started).
 * A plain browser opens its tab first, from the click, since a tab opened after the wait is taken for a
 * pop-up and blocked, and points it at the address once it arrives. The address must be a loopback
 * `http(s)` page, as `appPageUrl` requires; a refusal or a failed wait closes the tab and rejects.
 */
export async function openAppPageLater(address: () => Promise<string>): Promise<void> {
  const tab = isTauri() ? null : window.open('about:blank', '_blank');
  if (!isTauri() && tab === null) throw new Error('the browser blocked the page');
  try {
    const url = new URL(await address());
    const checked = appPageUrl(url.origin, `${url.pathname}${url.search}${url.hash}`);
    if (tab === null) {
      await invoke('open_app_page', { url: checked });
      return;
    }
    tab.opener = null;
    tab.location.href = checked;
  } catch (error) {
    tab?.close();
    throw error instanceof Error ? error : new Error(String(error));
  }
}

/**
 * Opens the page an agent names for a browser sign-in. The capability allows only
 * `https://auth.openai.com/*` and `https://dash.cloudflare.com/*` besides GitHub and Artificial Analysis; a plain
 * browser opens a tab.
 */
export function openSignInPage(url: string): Promise<void> {
  if (isTauri()) return openUrl(url);
  // A blocked pop-up answers null; `noopener` would answer null for a page that did open, so the
  // opened window is cut off from the app by hand. `noreferrer` would also answer null, so this path
  // (a plain browser: development and tests) sends a Referer rather than give up pop-up detection.
  const opened = window.open(url, '_blank');
  if (opened === null) return Promise.reject(new Error('the browser blocked the sign-in page'));
  opened.opener = null;
  return Promise.resolve();
}

/** Mirrors lanes, open cards and keep-awake into the menu bar. A no-op in a browser. */
export function updateTray(counts: TrayCounts): void {
  if (!isTauri()) return;
  invoke('update_tray', {
    lanes: counts.lanes,
    inbox: counts.inbox,
    keepAwake: counts.keepAwake,
  }).catch((error: unknown) => {
    console.warn('10db: could not update the menu bar', error);
  });
}

/**
 * Gives the native window the app's color scheme rather than the system's, so the traffic lights, menus
 * and scrollbars match the app. A no-op in a browser.
 */
export async function setWindowTheme(scheme: 'light' | 'dark'): Promise<void> {
  if (!isTauri()) return;
  await getCurrentWindow().setTheme(scheme);
}

/**
 * Brings 10db's window forward: shown if hidden to the menu bar, unminimized, then focused. A no-op in
 * a browser.
 */
export async function bringWindowForward(): Promise<void> {
  if (!isTauri()) return;
  const window = getCurrentWindow();
  await window.show();
  await window.unminimize();
  await window.setFocus();
}

let permission: Promise<boolean> | null = null;

/** Whether 10db may show notifications, asking macOS once. */
export function canNotify(): Promise<boolean> {
  permission ??= (async () =>
    (await isPermissionGranted()) || (await requestPermission()) === 'granted')();
  return permission;
}

const KIND_TITLES: Readonly<Record<InboxKind, string>> = {
  [InboxKind.Question]: '10db has a question',
  [InboxKind.Permission]: '10db needs a permission',
  [InboxKind.Proposal]: '10db has a proposal',
  [InboxKind.Review]: '10db has a review for you',
  [InboxKind.Flag]: '10db flagged something',
  [InboxKind.Check]: '10db has work for you to check',
  [InboxKind.Plan]: '10db has a plan for you to approve',
  [InboxKind.PlaybookMoveReport]: '10db could not move every setting',
  [InboxKind.Acceptance]: '10db shipped work with a criterion it could not confirm',
  [InboxKind.Watchpoint]: '10db has changes for you to look at',
  [InboxKind.Feedback]: 'A reviewer sent you feedback',
};

/** What a new card's notification says first: what kind of card waits, so the builder can judge it unopened. */
export function notificationTitle(item: InboxItemDto): string {
  if (mcpReview(item)) return '10db needs an MCP server approval';
  return KIND_TITLES[item.kind];
}

/** The longest body a card's notification shows. */
const NOTIFICATION_BODY_MAX = 120;

/**
 * A macOS notification for a new card, only while the window isn't focused (spec §7). It names the
 * project first, so a card from a project the builder isn't looking at is placed at a glance, and its
 * body is a short line, not the whole title.
 */
export async function notifyNewCard(item: InboxItemDto, projectName?: string): Promise<void> {
  if (!isTauri() || document.hasFocus()) return;
  if (!(await canNotify())) return;
  const kind = notificationTitle(item);
  sendNotification({
    title: projectName === undefined || projectName === '' ? kind : `${projectName}: ${kind}`,
    body: clipText(item.title, NOTIFICATION_BODY_MAX),
  });
}

/** A macOS notification with the given words, only while the window isn't focused. */
export async function notifyText(title: string, body: string): Promise<void> {
  if (!isTauri() || document.hasFocus()) return;
  if (!(await canNotify())) return;
  sendNotification({ title, body });
}

const DictationEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('preparing'), what: z.enum(['permission', 'download']) }),
  z.object({ type: z.literal('listening') }),
  z.object({ type: z.literal('level'), value: z.number() }),
  /** Everything heard so far. */
  z.object({ type: z.literal('words'), text: z.string() }),
  /** The last event; empty when nothing was heard. */
  z.object({ type: z.literal('done'), text: z.string() }),
  /** The last event. */
  z.object({
    type: z.literal('failed'),
    code: z.enum(['denied', 'no_microphone', 'engine', 'helper']),
  }),
]);
export type DictationEvent = z.infer<typeof DictationEvent>;

const DictationStarted = z.enum(['recording', 'system']);

/**
 * Records through 10db's dictation helper and passes on what it says; answers `system` where the shell
 * started macOS Dictation in the focused field instead. The handler is attached before the shell is asked,
 * since a `done` may arrive before the answer.
 */
export async function dictationStart(
  onEvent: (event: DictationEvent) => void,
): Promise<z.infer<typeof DictationStarted>> {
  const channel = new Channel();
  channel.onmessage = (message) => {
    const event = DictationEvent.safeParse(message);
    if (event.success) onEvent(event.data);
  };
  return DictationStarted.parse(await invoke('dictation_start', { onEvent: channel }));
}

/** Finishes the recording, keeping its words: a `done` follows. */
export async function dictationStop(): Promise<void> {
  await invoke('dictation_stop');
}

/** Ends the recording and drops its words: no event follows. */
export async function dictationCancel(): Promise<void> {
  await invoke('dictation_cancel');
}
