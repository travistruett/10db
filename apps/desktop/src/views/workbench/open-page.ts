import {
  BrowserSignInDto,
  NO_DEV_LOGIN_PROBLEM,
  DevUiConnectionDto,
  handOffTo,
  PreviewSignInDto,
  ReviewLinkDto,
  ReviewLinkState,
  type PassId,
  type ProjectId,
  type TaskId,
} from '@10db/contracts';
import { useState } from 'react';
import { z } from 'zod';
import { readJson } from '../../daemon/client';
import type { HostRef } from '../../daemon/connection';
import { useDaemon, useDaemonStatus } from '../../daemon/provider';
import { readLinkUrl } from '../../daemon/review-link-queries';
import { useRemoteHost } from '../../hosts/remote-host';
import { openPreview, previewAvailable } from '../../desktop/preview';
import { appPageUrl, openAppPageLater } from '../../desktop/tauri';
import type { ShareTarget } from './share-form';

// Workbench spec §4.3, design review D18: Open in Browser's first click for a page in a pass opens it
// in the builder's browser; after that it reads Copy Link, because the builder's tab is open already and
// hot reload keeps it current. What was opened is kept per pass in this browser; when the browser keeps
// nothing, the button still turns for as long as the view is open.

export interface OpenPageTarget {
  readonly passId: PassId;
  readonly taskId: TaskId;
  /** The page's route, or null when its area names none. */
  readonly route: string | null;
  /** The app address the page opens at (the pass copy's), or null when none answers. */
  readonly appUrl: string | null;
  /** The page's project, its folder and the page's name, for the Preview window; none, no Preview. */
  readonly preview?: {
    readonly projectId: ProjectId;
    readonly repoPath: string;
    readonly label: string;
  };
}

/** What stopped a page from opening, which says what can fix it. */
export const OpenFailure = {
  /** 10db's daemon didn't answer: trying again once it is back is the fix. */
  Daemon: 'daemon',
  /** The project's app address, route or dev login: Settings › App Preview is the fix. */
  Setup: 'setup',
  /** Anything else, such as the clipboard. */
  Other: 'other',
} as const;
export type OpenFailure = (typeof OpenFailure)[keyof typeof OpenFailure];

export interface OpenPageRefusal {
  /** What could not be done: "Couldn't open the Preview". */
  readonly title: string;
  /** Why, in a sentence. */
  readonly reason: string;
  readonly failure: OpenFailure;
  readonly retry: () => Promise<void>;
  readonly dismiss: () => void;
}

/** Which of the control's actions failed, so Try Again reruns it with the current connection. */
const OpenAction = { Launch: 'launch', Preview: 'preview', Copy: 'copy' } as const;
type OpenAction = (typeof OpenAction)[keyof typeof OpenAction];

export interface OpenPageControl {
  /** The page has been opened in this pass: the button copies its link. */
  readonly opened: boolean;
  /** Why the page could not be opened or its link copied; null when nothing failed. */
  readonly refusal: OpenPageRefusal | null;
  /** Opens the page, or copies its link once it has been opened. */
  readonly act: () => Promise<void>;
  /** Opens the page whether or not it was opened before. */
  readonly launch: () => Promise<void>;
  /**
   * Copies the page's link (⌘L), opened or not. In a window showing another Mac, where the app's own address
   * opens only on that Mac, it copies the page's live review link, and with none opens Share for Review.
   */
  readonly copy: () => Promise<void>;
  /** Share for Review is open for this page. */
  readonly sharing: boolean;
  readonly setSharing: (open: boolean) => void;
  /**
   * Opens the page in the project's Preview window, signed in with its dev login; null where there is
   * no Preview: outside the desktop app, and for 10db's own window, which the shell itself serves.
   */
  readonly preview: (() => Promise<void>) | null;
  /** Why there is no Preview, said under Mark Up Page in the menu; null when `preview` is set. */
  readonly previewOff: string | null;
  /** What Share for Review needs of the page; null where the page's project is not known. */
  readonly share: ShareTarget | null;
}

const storageKey = (passId: PassId): string => `tendb.workbench.opened.${passId}`;

function readOpened(passId: PassId): readonly string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(storageKey(passId)) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function rememberOpened(passId: PassId, taskId: TaskId): void {
  try {
    const held = readOpened(passId);
    if (!held.includes(taskId))
      localStorage.setItem(storageKey(passId), JSON.stringify([...held, taskId]));
  } catch {
    // Kept in this view's state alone.
  }
}

const LinkList = z.array(ReviewLinkDto);

/** The page has no Ready review link to copy. */
class NoReviewLinkError extends Error {
  override name = 'NoReviewLinkError';
  constructor() {
    super('This page has no review link yet.');
  }
}

/** The Preview opened, but signed out: the dev login failed its check in this copy. */
class SignedOutError extends Error {
  override name = 'SignedOutError';
  constructor(because: string) {
    super(`The page is open, but signed out: ${because}`);
  }
}

interface Address {
  readonly appUrl: string;
  readonly route: string;
}

/** The app address and the route to open, or why there are none. */
function addressOf(target: OpenPageTarget): Address {
  if (target.appUrl === null)
    throw new Error("The pass's app is starting, so the page has no address yet.");
  if (target.route === null) throw new Error('This page names no route.');
  return { appUrl: target.appUrl, route: target.route };
}

/** The origin of an app address, or null for none or one that doesn't parse. */
function originOf(appUrl: string | null): string | null {
  return appUrl === null ? null : (URL.parse(appUrl)?.origin ?? null);
}

/** Open in Browser, then Copy Link, for one page of a pass. */
export function useOpenPage(target: OpenPageTarget): OpenPageControl {
  const [openedHere, setOpenedHere] = useState<ReadonlySet<string>>(new Set());
  const [refused, setRefused] = useState<
    | (Omit<OpenPageRefusal, 'dismiss' | 'retry'> & {
        readonly key: string;
        readonly action: OpenAction;
      })
    | null
  >(null);
  const [sharing, setSharing] = useState(false);
  const { client, connection } = useDaemon();
  const host = useRemoteHost();
  const status = useDaemonStatus();
  const devUiOrigins = status.kind === 'connected' ? status.devUiOrigins : [];
  const key = `${target.passId}/${target.taskId}`;
  // 10db's own dev UI is handed the daemon's connection, whose port moves at each start, so its
  // button opens (and hands it again) every time instead of turning to Copy Link.
  const appOrigin = originOf(target.appUrl);
  const devUi = appOrigin !== null && devUiOrigins.includes(appOrigin);
  const opened =
    !devUi && (openedHere.has(key) || readOpened(target.passId).includes(target.taskId));
  const daemonDown = status.kind !== 'connected';
  const attempt = async (
    action: OpenAction,
    title: string,
    step: (address: Address) => Promise<void>,
    setup = true,
  ): Promise<void> => {
    try {
      await step(addressOf(target));
      setRefused(null);
    } catch (error) {
      // A request that never reached the daemon fails as a TypeError ("Load failed" in WebKit).
      const unreachable = error instanceof TypeError || daemonDown;
      setRefused({
        key,
        title: error instanceof SignedOutError ? 'Opened signed out' : title,
        reason: unreachable
          ? "10db's daemon isn't answering. It may be restarting; 10db reconnects on its own."
          : error instanceof Error
            ? error.message
            : String(error),
        failure: unreachable
          ? OpenFailure.Daemon
          : setup && target.appUrl !== null
            ? OpenFailure.Setup
            : OpenFailure.Other,
        action,
      });
    }
  };
  const copy = ({ appUrl, route }: Address) =>
    navigator.clipboard.writeText(appPageUrl(appUrl, route));
  const about = target.preview;
  /**
   * A fresh sign-in link for the page from the project's dev login, or why there is none. The link
   * holds a token: it is opened and dropped, never copied or kept.
   */
  const signedInLink = async (
    route: string,
  ): Promise<{ readonly url: string } | { readonly problem: string }> => {
    if (about === undefined) return { problem: "the page's project isn't known" };
    try {
      const answer = await readJson(
        // The route reads its body itself, so the typed client has no `json` for it.
        await client.projects[':projectId']['browser-sign-in'].$post(
          { param: { projectId: about.projectId } },
          { init: { body: JSON.stringify({ route }) } },
        ),
        BrowserSignInDto,
      );
      return answer.ok ? { url: answer.url } : { problem: answer.problem };
    } catch (error) {
      return { problem: error instanceof Error ? error.message : String(error) };
    }
  };
  const launch = () =>
    attempt(OpenAction.Launch, "Couldn't open the page in your browser", async (address) => {
      // The tab opens from the click and is pointed at the address once it is known, so a browser doesn't take
      // it for a pop-up. 10db's own dev UI gets the daemon's read-only dev UI token in the fragment, never the
      // app's own; a copied link carries neither. Any other app signs the builder in with its dev login, so the
      // page opens signed in; the bare address opens when there is no dev login, and with the reason said when
      // it fails.
      const signedOut = { because: null as string | null };
      await openAppPageLater(async () => {
        const handed = devUi
          ? await readJson(await client['dev-ui'].connection.$get(), DevUiConnectionDto)
          : null;
        const link = devUi ? null : await signedInLink(address.route);
        if (link !== null && 'url' in link) return link.url;
        if (link !== null && link.problem !== NO_DEV_LOGIN_PROBLEM)
          signedOut.because = link.problem;
        const url = appPageUrl(address.appUrl, address.route);
        return handed === null
          ? url
          : handOffTo(url, appOrigin, { url: connection.url, token: handed.token });
      });
      rememberOpened(target.passId, target.taskId);
      setOpenedHere((held) => new Set(held).add(key));
      if (signedOut.because !== null) throw new SignedOutError(signedOut.because);
    });
  const copyReviewLink = async (shown: HostRef): Promise<void> => {
    if (about === undefined) {
      setRefused({
        key,
        title: "Couldn't copy the page's link",
        reason: `This page runs on ${shown.name}. Open it there.`,
        failure: OpenFailure.Other,
        action: OpenAction.Copy,
      });
      return;
    }
    const lookup = { none: false };
    const url = client['review-links']
      .$get({ query: { projectId: about.projectId } })
      .then((res) => readJson(res, LinkList))
      .then((links) => {
        // The daemon lists them oldest first, so the newest is the last that matches.
        const link = links.findLast(
          (one) => one.taskId === target.taskId && one.state === ReviewLinkState.Ready,
        );
        if (link === undefined) {
          lookup.none = true;
          throw new NoReviewLinkError();
        }
        return readLinkUrl(client, link.id);
      });
    try {
      // The item holds a promise, so the write starts inside the key press; WebKit refuses one made after an await.
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/plain': url.then((text) => new Blob([text], { type: 'text/plain' })),
        }),
      ]);
      setRefused(null);
    } catch (error) {
      if (lookup.none) {
        setRefused(null);
        setSharing(true);
        return;
      }
      setRefused({
        key,
        title: "Couldn't copy the page's review link",
        reason: error instanceof Error ? error.message : String(error),
        failure: error instanceof TypeError || daemonDown ? OpenFailure.Daemon : OpenFailure.Other,
        action: OpenAction.Copy,
      });
    }
  };
  const copyLink = () =>
    host === null
      ? attempt(OpenAction.Copy, "Couldn't copy the page's link", copy, false)
      : copyReviewLink(host);
  const act = () => (opened ? copyLink() : launch());
  const ownWindow = originOf(target.appUrl) === window.location.origin;
  const preview =
    about !== undefined && previewAvailable() && !ownWindow
      ? () =>
          attempt(OpenAction.Preview, "Couldn't open Mark Up Page", async ({ appUrl, route }) => {
            if (devUi) {
              // 10db's own dev UI signs in by the daemon's handed connection, as Open in Browser
              // hands it, not by a dev login: the route carries it in its fragment.
              const handed = await readJson(
                await client['dev-ui'].connection.$get(),
                DevUiConnectionDto,
              );
              const page = new URL(
                handOffTo(appPageUrl(appUrl, route), appOrigin, {
                  url: connection.url,
                  token: handed.token,
                }),
              );
              await openPreview({
                projectId: about.projectId,
                appUrl,
                route: `${page.pathname}${page.search}${page.hash}`,
                taskId: target.taskId,
                pageLabel: about.label,
                repoPath: about.repoPath,
                copyId: null,
              });
              return;
            }
            const signIn = await readJson(
              await client.projects[':projectId'].preview['sign-in'].$post({
                param: { projectId: about.projectId },
              }),
              PreviewSignInDto,
            );
            if (!signIn.ok) throw new Error(signIn.problem);
            await openPreview({
              projectId: about.projectId,
              appUrl,
              route,
              taskId: target.taskId,
              pageLabel: about.label,
              repoPath: about.repoPath,
              copyId: signIn.copyId,
            });
            // A copy whose dev login failed its check opens signed out: the window says why.
            if (signIn.signedOutBecause !== null) throw new SignedOutError(signIn.signedOutBecause);
          })
      : null;
  const previewOff =
    preview !== null
      ? null
      : !previewAvailable()
        ? 'Only in the 10db desktop app.'
        : ownWindow
          ? "Not for 10db's own pages: open them in the browser."
          : "Not here: this page's project isn't known.";
  return {
    opened,
    refusal:
      refused?.key === key
        ? {
            title: refused.title,
            reason: refused.reason,
            failure: refused.failure,
            retry:
              refused.action === OpenAction.Preview
                ? (preview ?? launch)
                : refused.action === OpenAction.Copy
                  ? copyLink
                  : launch,
            dismiss: () => {
              setRefused(null);
            },
          }
        : null,
    act,
    launch,
    copy: copyLink,
    sharing,
    setSharing,
    preview,
    previewOff,
    share:
      about === undefined
        ? null
        : {
            taskId: target.taskId,
            projectId: about.projectId,
            pageLabel: about.label,
            route: target.route,
          },
  };
}
