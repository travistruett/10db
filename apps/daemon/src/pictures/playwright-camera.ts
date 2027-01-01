import {
  handOffTo,
  LIVE_BOXES_MAX,
  LiveBox,
  mockupDocument,
  routeUrl,
  ScreenTheme,
  StoryFailure,
} from '@10db/contracts';
import { z } from 'zod';
import type { BrowserContext, BrowserContextOptions, Page, Response } from 'playwright-core';
import { systemClock, type Clock } from '../clock';
import type { Logger } from '../log';
import { NO_ANSWER, NO_ANSWER_HEADER, type AppProxy } from './app-proxy';
import { APP_NOT_HELD_PROBLEM } from './sign-in-output';
import { BrowserStuckError, type BrowserHost, type ClosableBrowser } from './browser-host';
import {
  failedShot,
  ARIA_TEXT_MAX_BYTES,
  FULL_PAGE_MAX_HEIGHT,
  ShotOutcome,
  SignInError,
  type PageCamera,
  type Shot,
  type StoryFrame,
  type StoryPlay,
  type CropInput,
} from './camera';
import { LIVE_TEXT_SCRIPT } from './live-text';
import { requestAllowed, type CameraReach } from './origin-guard';
import { DeadlineError, withDeadline } from './deadline';
import { addressForLog, loadFailure } from './load-failure';
import { capOverlayText, OVERLAY_SELECTORS } from './overlay';
import {
  callKey,
  EVIDENCE_SCRIPT,
  failedCallTracker,
  pageNotReady,
  SettleReason,
  type FailedCallTracker,
  type PageEvidence,
} from './page-ready';
import { decodePicture, GRID, motionCells } from './picture-diff';
import { shotOutcome, type PageLoad } from './shot-outcome';
import { StorageState } from './storage-state';
import { captionedFrameHtml, frameSize } from './story-frames';
import { runSteps, storyUrl } from './story-player';

/** A dev server compiles a page on its first visit, which takes most of a minute on a busy Mac. */
const LOAD_TIMEOUT_MS = 60_000;
/** How long a loaded page gets to go quiet, and its fonts to load, before it is shot anyway. */
const SETTLE_TIMEOUT_MS = 5_000;
/** How long a loaded page gets to become ready when a shot names no budget. */
const READY_BUDGET_MS = 5_000;
/** The wait between two looks at a page that is not ready, and between the two shots that must match. */
const READY_POLL_MS = 250;
/** How long one shot or sign-in may take in all, whatever the page does. */
export const SHOT_DEADLINE_MS = 90_000;
/** How long closing a context may take before it is left to the browser. */
const CLOSE_TIMEOUT_MS = 10_000;
/** How long the full-page shot and the aria read of a kept page each get; a page that is slower keeps neither. */
const PAGE_KEEP_MS = 10_000;
/** How long reading an overlay's text may take. */
const OVERLAY_READ_MS = 1_000;

/** The room a crop leaves round its element, in CSS pixels. */
const CROP_PADDING = 24;
/** The longest side of a crop, in device pixels: a larger clip is taken at 1 device pixel to a CSS one. */
const CROP_LONG_SIDE_MAX = 1_600;
/** The most device pixels per CSS pixel a crop is taken at. */
const CROP_DPR_MAX = 3;
/** How long a crop waits for its element to scroll into view. */
const CROP_SCROLL_MS = 5_000;

/** The part of a Playwright context the camera uses. */
type CameraContext = Pick<
  BrowserContext,
  'addCookies' | 'close' | 'newPage' | 'route' | 'routeWebSocket' | 'storageState'
>;

/** The part of Playwright's `Browser` the camera uses. */
export interface CameraBrowser extends ClosableBrowser {
  newContext(options?: BrowserContextOptions): Promise<CameraContext>;
}

/**
 * Lets through only what `requestAllowed` allows, and names in the log what it refused. A redirect's
 * next hop never reaches a route, so the daemon's proxy is what holds; this is the first check.
 */
async function guard(
  context: CameraContext,
  reach: CameraReach | null,
  logger: Logger,
): Promise<void> {
  // No reach at all (a drawn mock-up): the page's own blank page and data: URLs, nothing else.
  const allowed = (url: string): boolean =>
    reach === null ? url === 'about:blank' || url.startsWith('data:') : requestAllowed(reach, url);
  const hidePath = reach?.signIn === true || reach?.held !== undefined;
  await context.route('**/*', async (route, request) => {
    const url = request.url();
    if (allowed(url)) {
      await route.continue();
      return;
    }
    logger.info(
      { url: addressForLog(url, hidePath) },
      'the pictures browser refused a request off the app',
    );
    await route.abort('blockedbyclient');
  });
  await context.routeWebSocket(
    () => true,
    (socket) => {
      const url = socket.url();
      if (reach !== null && requestAllowed(reach, url)) {
        socket.connectToServer();
        return;
      }
      logger.info(
        { url: addressForLog(url, hidePath) },
        'the pictures browser refused a WebSocket off the app',
      );
      void socket.close({ code: 1008, reason: 'off the app' });
    },
  );
}

/** Why a load or a sign-in failed when the proxy, not the app, answered. */
const APP_DID_NOT_ANSWER = 'the app did not answer';

/** Whether the answer is the proxy's own 502: the app refused the connection, reset it or garbled it. */
function unanswered(response: Response | null): boolean {
  return response?.headers()[NO_ANSWER_HEADER] === NO_ANSWER;
}

/** The text of the first dev-server overlay up on the page, capped; null when none is. */
async function overlayOn(page: Page): Promise<string | null> {
  for (const overlay of OVERLAY_SELECTORS) {
    if ((await page.locator(overlay.selector).count()) === 0) continue;
    const text = await page
      .locator(overlay.text)
      .first()
      .innerText({ timeout: OVERLAY_READ_MS })
      .catch(() => '');
    return capOverlayText(text);
  }
  return null;
}

/** A bootstrap page can navigate again while the camera waits for the actual app. */
function documentStatus(page: Page): () => number | null {
  let status: number | null = null;
  page.on('response', (response) => {
    const request = response.request();
    if (request.isNavigationRequest() && request.frame() === page.mainFrame())
      status = response.status();
  });
  return () => status;
}

/**
 * Loads `url` and waits, within bounds, for the page to go quiet and its fonts to load; all of it
 * within `budgetMs` when one is given.
 */
async function load(
  page: Page,
  url: string,
  budgetMs: number = Number.POSITIVE_INFINITY,
  latestStatus = documentStatus(page),
): Promise<PageLoad> {
  const startedAt = Date.now();
  const left = (cap: number): number =>
    Math.max(1, Math.min(cap, budgetMs - (Date.now() - startedAt)));
  // The page's own data requests that fail on the server while it loads: its error shows, not the app. An app
  // that asks again and gets its answer, even once the load is over, shows its pages.
  const failing = new Map<string, number>();
  let loading = true;
  const appOrigin = new URL(url).origin;
  page.on('response', (response: Response): void => {
    const request = response.request();
    const kind = request.resourceType();
    if ((kind !== 'fetch' && kind !== 'xhr') || new URL(response.url()).origin !== appOrigin)
      return;
    const call = callKey(request.method(), response.url());
    if (response.status() < 500) failing.delete(call);
    else if (loading) failing.set(call, response.status());
  });
  try {
    return await loadWatched();
  } finally {
    loading = false;
  }

  async function loadWatched(): Promise<PageLoad> {
    let status: number | null;
    try {
      const response = await page.goto(url, { waitUntil: 'load', timeout: left(LOAD_TIMEOUT_MS) });
      if (unanswered(response)) {
        return {
          error: APP_DID_NOT_ANSWER,
          landedUrl: null,
          status: null,
          overlayText: null,
          unanswered: true,
          dataError: null,
        };
      }
      status = response?.status() ?? null;
    } catch (error) {
      return {
        error: loadFailure(error),
        landedUrl: null,
        status: null,
        overlayText: null,
        unanswered: false,
        dataError: null,
      };
    }
    await page
      .waitForLoadState('networkidle', { timeout: left(SETTLE_TIMEOUT_MS) })
      .catch(() => undefined);
    await page
      // An expression, since the daemon is typed without the DOM.
      .waitForFunction("document.fonts.status === 'loaded'", undefined, {
        timeout: left(SETTLE_TIMEOUT_MS),
      })
      .catch(() => undefined);
    return {
      error: null,
      landedUrl: page.url(),
      get status() {
        return latestStatus() ?? status;
      },
      overlayText: await overlayOn(page),
      unanswered: false,
      get dataError() {
        const [failed] = failing.values();
        return failed === undefined ? null : { status: failed };
      },
    };
  }
}

/** Feeds the page's fetch and XHR answers and failures to `calls`; scripts, images and the like are not the app's data. */
function watchCalls(page: Page, calls: FailedCallTracker): void {
  const isCall = (type: string): boolean => type === 'fetch' || type === 'xhr';
  page.on('response', (response) => {
    const request = response.request();
    if (isCall(request.resourceType()))
      calls.answered(request.method(), response.url(), response.status());
  });
  page.on('requestfailed', (request) => {
    if (isCall(request.resourceType()))
      calls.failed(request.method(), request.url(), request.failure()?.errorText ?? '');
  });
}

/** What the page's one fixed script answers. */
const PageCounts = z.object({
  busy: z.number(),
  infinite: z.number(),
  alerts: z.number().default(0),
  loadingText: z.number().default(0),
});

/** What the page says of itself, through 10db's one fixed script; a page that will not answer counts as ready. */
async function evidenceOf(
  page: Page,
  readySelector: string | null,
  calls: FailedCallTracker | null,
): Promise<PageEvidence> {
  const answer = await page.evaluate<unknown>(EVIDENCE_SCRIPT).catch(() => null);
  const { busy, infinite, alerts, loadingText } = PageCounts.safeParse(answer).data ?? {
    busy: 0,
    infinite: 0,
    alerts: 0,
    loadingText: 0,
  };
  let ready: boolean | null = null;
  if (readySelector !== null) {
    // `css=` keeps a project's string from picking another selector engine.
    ready =
      !readySelector.includes('>>') &&
      (await page
        .locator(`css=${readySelector}`)
        .first()
        .isVisible()
        .catch(() => false));
  }
  return {
    busyMarkers: busy,
    infiniteAnimations: infinite,
    alerts,
    loadingText,
    failedCalls: calls?.count() ?? 0,
    readySelector: ready,
  };
}

interface Settled {
  readonly png: Uint8Array;
  /** Null when the page settled. */
  readonly reason: SettleReason | null;
  readonly motionCells: readonly number[];
}

/** A grid cell is motion when it differed in this many of the diffs between a shot's looks at the page. */
const MOTION_MIN_DIFFS = 2;
/** More of the page than this share in motion is a page still changing, not one with a ticking corner. */
const MOTION_MAX_SHARE = 0.25;

/**
 * Waits, up to `budgetMs`, for the page to be ready (`pageNotReady`) and then for two shots in a row to
 * be equal, keeping the grid cells that kept differing between earlier shots as the page's motion (a cell
 * that changed once is a page that moved on, not one that moves). A mask over a quarter of the page is a
 * page still changing. Answers the last shot taken, and why the page did not settle when it did not.
 */
async function settle(
  page: Page,
  clock: Clock,
  input: {
    readonly readySelector: string | null;
    readonly budgetMs: number;
    readonly viewport: { readonly width: number; readonly height: number };
    readonly signal: AbortSignal;
    /** The calls the page made, when they are watched: a failed one means the app did not load. */
    readonly calls?: FailedCallTracker;
  },
): Promise<Settled> {
  const until = clock.now().getTime() + input.budgetMs;
  const shoot = async (): Promise<Uint8Array> =>
    new Uint8Array(
      await page.screenshot({ type: 'png', animations: 'disabled', caret: 'hide', scale: 'css' }),
    );
  const diffs = new Map<number, number>();
  const motion = (): number[] =>
    [...diffs].filter(([, n]) => n >= MOTION_MIN_DIFFS).map(([cell]) => cell);
  const cells = Math.ceil(input.viewport.width / GRID) * Math.ceil(input.viewport.height / GRID);
  /** The answer for a page that settled (or ran out of time): too much motion is never settled. */
  const answer = (png: Uint8Array, reason: SettleReason | null): Settled => {
    const moving = motion();
    return moving.length > cells * MOTION_MAX_SHARE
      ? { png, reason: SettleReason.StillChanging, motionCells: moving }
      : { png, reason, motionCells: moving };
  };
  let previous: Uint8Array | null = null;
  let last: Uint8Array | null = null;
  let reason: SettleReason;
  for (;;) {
    input.signal.throwIfAborted();
    const notReady = pageNotReady(await evidenceOf(page, input.readySelector, input.calls ?? null));
    if (notReady === null) {
      const png = await shoot();
      last = png;
      if (previous !== null && Buffer.compare(previous, png) === 0) return answer(png, null);
      if (previous !== null) {
        try {
          for (const cell of motionCells(decodePicture(previous), decodePicture(png)))
            diffs.set(cell, (diffs.get(cell) ?? 0) + 1);
        } catch {
          // A shot that will not decode adds no motion; the shots still have to match.
        }
      }
      previous = png;
      reason = SettleReason.StillChanging;
    } else {
      previous = null;
      reason = notReady;
    }
    if (clock.now().getTime() >= until) break;
    await page.waitForTimeout(READY_POLL_MS);
  }
  return answer(last ?? (await shoot()), reason);
}

type Area = NonNullable<CropInput['area']>;

const AreaBox = z.object({ x: z.number(), y: z.number(), width: z.number(), height: z.number() });

/**
 * Runs in the page: scrolls the element and everything round it until a box in what the element holds shows,
 * and answers where the box is on the screen; null without the element. The selector and the box are a
 * reviewer's, so they enter as JSON literals, and the selector reaches `querySelector` alone.
 */
const showAreaScript = (selector: string, area: Area): string => `(() => {
  const held = document.querySelector(${JSON.stringify(selector)});
  const area = ${JSON.stringify({ x: area.x, y: area.y, width: area.width, height: area.height })};
  if (held === null) return null;
  const root = document.scrollingElement;
  const spot = () => {
    const r = held.getBoundingClientRect();
    return {
      x: r.left + area.x - (held === root ? 0 : held.scrollLeft),
      y: r.top + area.y - (held === root ? 0 : held.scrollTop),
      width: area.width,
      height: area.height,
    };
  };
  const by = (from, size, start, room) =>
    from < start ? from - start : Math.max(0, Math.min(from + size - start - room, from - start));
  const show = (node, left, top, width, height) => {
    const at = spot();
    node.scrollBy({
      left: by(at.x, at.width, left, width),
      top: by(at.y, at.height, top, height),
      behavior: 'instant',
    });
  };
  for (let node = held; node !== null; node = node.parentElement) {
    if (node === root) continue;
    const r = node.getBoundingClientRect();
    show(node, r.left + node.clientLeft, r.top + node.clientTop, node.clientWidth, node.clientHeight);
  }
  if (root !== null) show(root, 0, 0, innerWidth, innerHeight);
  return spot();
})()`;

/** Runs in the page: the document's scrolled height, to tell a page that fits the full-page cap. */
const PAGE_HEIGHT_SCRIPT =
  'Math.max(document.documentElement.scrollHeight, document.body === null ? 0 : document.body.scrollHeight)';

/**
 * The page's whole height as a PNG, its aria snapshot and its live-text boxes, taken right after a settled viewport shot. A page
 * taller than `FULL_PAGE_MAX_HEIGHT` (an endless list) gives no full page; a part that fails is null, never
 * a failed shot.
 */
async function pageKept(page: Page): Promise<{
  readonly fullPng: Uint8Array | null;
  readonly ariaText: string | null;
  readonly liveBoxes: readonly LiveBox[];
}> {
  const height = z
    .number()
    .safeParse(await page.evaluate<unknown>(PAGE_HEIGHT_SCRIPT).catch(() => null));
  const fullPng =
    height.success && height.data <= FULL_PAGE_MAX_HEIGHT
      ? await page
          .screenshot({
            type: 'png',
            animations: 'disabled',
            caret: 'hide',
            scale: 'css',
            fullPage: true,
            timeout: PAGE_KEEP_MS,
          })
          .then((png) => new Uint8Array(png))
          .catch(() => null)
      : null;
  const ariaText = await page
    .locator('body')
    .ariaSnapshot({ timeout: PAGE_KEEP_MS })
    .then((text) => Buffer.from(text).subarray(0, ARIA_TEXT_MAX_BYTES).toString('utf8'))
    .catch(() => null);
  // The page's own answer is parsed, and any failure is no boxes: the verdict then reads text only.
  const boxes = z
    .array(LiveBox)
    .max(LIVE_BOXES_MAX)
    .safeParse(
      // A page that hangs must not hang the shot.
      await withDeadline(
        systemClock,
        PAGE_KEEP_MS,
        () => page.evaluate<unknown>(LIVE_TEXT_SCRIPT),
        () => undefined,
      ).catch(() => null),
    );
  return { fullPng, ariaText, liveBoxes: boxes.success ? boxes.data : [] };
}

/**
 * The story's frames with their captions under them, drawn on a blank page beside the app's, so a caption
 * is never on a signed-in page and the browser does the scaling and the wrapping.
 */
async function captioned(
  context: CameraContext,
  frames: readonly StoryFrame[],
  viewport: { readonly width: number; readonly height: number },
): Promise<StoryFrame[]> {
  const size = frameSize(viewport);
  const page = await context.newPage();
  await page.setViewportSize(size);
  const captions = frames.map((frame) => frame.caption);
  const drawn: StoryFrame[] = [];
  for (const [at, { png, caption }] of frames.entries()) {
    await page.setContent(captionedFrameHtml({ png, at, captions, size }), {
      waitUntil: 'load',
      timeout: PAGE_KEEP_MS,
    });
    const picture = await page.screenshot({
      type: 'png',
      fullPage: true,
      caret: 'hide',
      scale: 'css',
      timeout: PAGE_KEEP_MS,
    });
    drawn.push({ png: new Uint8Array(picture), caption });
  }
  return drawn;
}

/** One lost proof ends this use, including simultaneous requests that answer out of order. */
function guardedReach(
  app: string,
  daemon: string | null,
  signal: AbortSignal,
  held?: () => Promise<boolean>,
): CameraReach {
  if (held === undefined) return { app, daemon };
  let lost = false;
  return {
    app,
    daemon,
    async held() {
      if (lost || signal.aborted) return false;
      try {
        if (!(await held())) lost = true;
      } catch {
        lost = true;
      }
      return !lost && !signal.aborted;
    },
  };
}

/** What one shot or sign-in runs with. */
interface ContextRun {
  readonly browser: CameraBrowser;
  readonly proxy: AppProxy;
  /** What the page may reach; null for a page that may reach nothing. */
  readonly reach: CameraReach | null;
  readonly signal: AbortSignal;
  readonly logger: Logger;
  readonly clock: Clock;
  readonly deadlineMs: number;
}

/**
 * Runs `fn` in a fresh context with the proxy letting the app through, and settles within the run's
 * deadline whatever the page does: past it, or when `signal` aborts, the context is closed. Every
 * context refuses downloads, blocks service workers and records nothing.
 */
async function inContext<T>(
  run: ContextRun,
  options: BrowserContextOptions,
  fn: (context: CameraContext) => Promise<T>,
): Promise<T> {
  run.signal.throwIfAborted();
  if (run.reach?.held !== undefined && !(await run.reach.held()))
    throw new SignInError(APP_NOT_HELD_PROBLEM);
  run.proxy.allow(run.reach);
  const context = await run.browser.newContext({
    ...options,
    acceptDownloads: false,
    serviceWorkers: 'block',
  });
  // One close for the context: Playwright answers a second call at once while the first is still
  // under way, so only the first one says whether the page went.
  let closing: Promise<void> | null = null;
  const close = (): Promise<void> => (closing ??= context.close());
  const stop = (): void => {
    void close().catch(() => undefined);
  };
  try {
    // The signal is watched by the race itself: once a context closes under it, a pending Playwright
    // call may never settle. An abort while the context was being made is seen here too.
    return await withDeadline(
      run.clock,
      run.deadlineMs,
      async () => {
        await guard(context, run.reach, run.logger);
        return fn(context);
      },
      stop,
      run.signal,
    );
  } finally {
    const closed = await withDeadline(run.clock, CLOSE_TIMEOUT_MS, close, () => undefined).then(
      () => true,
      // A close that fails (its browser gone, or the context closed already) leaves no page running;
      // only one that never ends does.
      (error: unknown) => !(error instanceof DeadlineError),
    );
    // A page that would not close may still be running, and could reach the next app the proxy
    // lets through: the host closes the browser before this use settles.
    // oxlint-disable-next-line no-unsafe-finally -- a stuck page outranks whatever the use answered
    if (!closed) throw new BrowserStuckError('a page of the app would not close');
  }
}

export interface PlaywrightCameraOptions {
  readonly clock?: Clock;
  /** How long one shot or sign-in may take, from its fresh context to its answer. */
  readonly deadlineMs?: number;
}

/** An app may serve an index document for every URL, so a review link's page is checked as it renders. */
export type GuestPageCheck = (input: {
  /** The app's address, with no path. */
  readonly appUrl: string;
  readonly route: string;
  readonly readySelector: string | null;
  readonly cookies: readonly { readonly name: string; readonly value: string }[];
  readonly signal: AbortSignal;
}) => Promise<string | null>;

const MISSING_PAGE =
  /^(?:error[ :–—-]*)?(?:404(?:\s*[:|–—-]?\s*(?:(?:page |route )?not found)?)?|(?:page |route )?not found)[.!]?$/i;

/** The picture browser's per-app proxy and context deadline also apply to a review link's page. */
export function createGuestPageCheck<B extends CameraBrowser>(
  host: BrowserHost<B>,
  logger: Logger,
): GuestPageCheck {
  return async ({ appUrl, route, readySelector, cookies, signal }) => {
    const app = new URL(appUrl).origin;
    const url = routeUrl(app, route);
    if (url === null) return 'is not a route on the app';
    signal.throwIfAborted();
    try {
      return await host.use((browser, proxy) =>
        inContext(
          {
            browser,
            proxy,
            reach: { app, daemon: null },
            signal,
            logger,
            clock: systemClock,
            deadlineMs: SHOT_DEADLINE_MS,
          },
          { reducedMotion: 'reduce' },
          async (context) => {
            await context.addCookies(cookies.map(({ name, value }) => ({ name, value, url: app })));
            const page = await context.newPage();
            const loaded = await load(page, url);
            if (loaded.error !== null || loaded.status === null)
              return 'could not be opened in the browser';
            if (loaded.status >= 400) return `answered ${String(loaded.status)} in the browser`;
            if (loaded.overlayText !== null) return 'shows an error overlay';
            const marker =
              readySelector === null
                ? true
                : !readySelector.includes('>>') &&
                  (await page
                    .locator(`css=${readySelector}`)
                    .first()
                    .waitFor({ state: 'visible', timeout: READY_BUDGET_MS })
                    .then(
                      () => true,
                      () => false,
                    ));
            const landed = new URL(page.url());
            if (landed.origin !== app) return 'left the app';
            if (
              landed.pathname !== new URL(url).pathname &&
              (/\/(?:login|log-in|signin|sign-in)\/?$/i.test(landed.pathname) ||
                (await page.locator('input[type="password"]:visible').count()) > 0)
            )
              return 'redirected to sign-in';
            const headings = await page
              .locator('h1:visible, main h2:visible, [role="heading"]:visible')
              .allInnerTexts();
            const title = await page.title();
            const body = (await page.locator('body').innerText()).trim();
            if ([title, ...headings, body].some((value) => MISSING_PAGE.test(value.trim())))
              return 'rendered a page not found message';
            if (!marker) return 'never showed the configured ready selector';
            if (
              !body &&
              (await page
                .locator(
                  'img:visible, canvas:visible, svg:visible, video:visible, input:visible, iframe:visible',
                )
                .count()) === 0
            )
              return 'rendered a blank page';
            return null;
          },
        ),
      );
    } catch {
      signal.throwIfAborted();
      return 'could not be checked in the picture browser. Check the browser in Settings and try again';
    }
  };
}

/** The camera on the daemon's pinned Chromium. One shot or sign-in runs at a time (`BrowserHost.use`). */
export function createPlaywrightCamera<B extends CameraBrowser>(
  host: BrowserHost<B>,
  logger: Logger,
  options: PlaywrightCameraOptions = {},
): PageCamera {
  const log = logger.child({ module: 'pictures' });
  const clock = options.clock ?? systemClock;
  const deadlineMs = options.deadlineMs ?? SHOT_DEADLINE_MS;
  const settleLine = `did not settle within ${String(Math.round(deadlineMs / 1000))} s`;
  const runOf = (
    browser: CameraBrowser,
    proxy: AppProxy,
    reach: CameraReach | null,
    signal: AbortSignal,
  ) => ({
    browser,
    proxy,
    reach,
    signal,
    logger: log,
    clock,
    deadlineMs,
  });
  return {
    async playStory(input) {
      const { appUrl, route, viewport, theme, storageState, devUi, signal, fixedTime } = input;
      const readySelector = input.readySelector ?? null;
      const ended = (
        why: StoryFailure,
        extra: Partial<Pick<StoryPlay, 'elsewhere' | 'cameraFailed'>> = {},
      ): StoryPlay => ({
        ok: false,
        steps: [],
        frames: [],
        why,
        elsewhere: false,
        cameraFailed: false,
        ...extra,
      });
      const url = storyUrl(input, route);
      if (url === null) return ended(StoryFailure.NotLoaded);
      const reach = guardedReach(appUrl, devUi?.url ?? null, signal, input.held);
      signal.throwIfAborted();
      const played = host.use((browser, proxy) =>
        inContext(
          runOf(browser, proxy, reach, signal),
          {
            viewport: { width: viewport.width, height: viewport.height },
            deviceScaleFactor: 1,
            colorScheme: theme === ScreenTheme.Default ? null : theme,
            reducedMotion: 'reduce',
            ...(storageState === null ? {} : { storageState }),
          },
          async (context): Promise<StoryPlay> => {
            const page = await context.newPage();
            // The clock starts at the time its picture was taken at and runs on: a search that waits for
            // typing to stop reads the time to know when, and never runs on a page whose time stands still.
            if (fixedTime !== undefined) await page.clock.install({ time: fixedTime });
            const latestStatus = documentStatus(page);
            const calls = failedCallTracker((at) => requestAllowed(reach, at));
            watchCalls(page, calls);
            const settleFor = async (
              budgetMs: number,
              watched?: FailedCallTracker,
            ): Promise<SettleReason | null> =>
              (
                await settle(page, clock, {
                  readySelector: null,
                  budgetMs,
                  viewport,
                  signal,
                  ...(watched === undefined ? {} : { calls: watched }),
                })
              ).reason;
            /** Loads a page of the story; one whose data failed gets the time to ask for it again. */
            const open = async (to: string, budgetMs?: number): Promise<PageLoad> => {
              const until = clock.now().getTime() + (budgetMs ?? Number.POSITIVE_INFINITY);
              const opened = await load(page, to, budgetMs, latestStatus);
              if (opened.dataError !== null)
                await settleFor(
                  Math.max(0, Math.min(SETTLE_TIMEOUT_MS, until - clock.now().getTime())),
                  calls,
                );
              return opened;
            };
            const loaded = await open(url);
            const { outcome } = shotOutcome(appUrl, route, loaded);
            if (outcome !== ShotOutcome.Clean) {
              return ended(StoryFailure.NotLoaded, {
                elsewhere: outcome === ShotOutcome.Elsewhere,
              });
            }
            await settleFor(SETTLE_TIMEOUT_MS);
            const run = await runSteps(page, input, clock, {
              settle: (budgetMs) => settleFor(budgetMs),
              readyDeclared: async () =>
                (await evidenceOf(page, readySelector, null)).readySelector === true,
              documentFailed: () => (latestStatus() ?? 0) >= 400,
              load: open,
              logger: log,
            });
            const story = { ...run, elsewhere: false, cameraFailed: false };
            if (run.frames.length === 0) return story;
            try {
              return { ...story, frames: await captioned(context, run.frames, viewport) };
            } catch (error) {
              signal.throwIfAborted();
              log.warn({ err: String(error) }, 'the captions of a story could not be drawn');
              return ended(StoryFailure.NotDrawn);
            }
          },
        ),
      );
      try {
        const result = await played;
        if (reach.held !== undefined && !(await reach.held())) return ended(StoryFailure.NotLoaded);
        return result;
      } catch (error) {
        if (error instanceof SignInError) return ended(StoryFailure.NotLoaded);
        if (error instanceof DeadlineError) {
          return ended(StoryFailure.TimedOut, { cameraFailed: true });
        }
        if (error instanceof BrowserStuckError) {
          return ended(StoryFailure.BrowserOff, { cameraFailed: true });
        }
        throw error;
      }
    },

    async shoot({
      appUrl,
      route,
      viewport,
      theme,
      storageState,
      devUi,
      signal,
      held,
      readySelector = null,
      settleMs = READY_BUDGET_MS,
      fixedTime,
      keepPage = false,
    }) {
      const failed = (
        reason: string,
        landedUrl: string | null = null,
        cameraFailed = false,
      ): Shot => failedShot(viewport, reason, { landedUrl, cameraFailed });
      const routed = routeUrl(appUrl, route);
      if (routed === null) return failed(`${route} is not a route on ${appUrl}`, null, true);
      // 10db's own dev UI reads the daemon, so it is handed the read-only token as Open Page hands it.
      const url = devUi === null ? routed : handOffTo(routed, new URL(appUrl).origin, devUi);
      const reach = guardedReach(appUrl, devUi?.url ?? null, signal, held);
      // Aborted already: never wait for the browser, nor launch it.
      signal.throwIfAborted();
      const shot = host.use((browser, proxy) =>
        inContext(
          runOf(browser, proxy, reach, signal),
          {
            viewport: { width: viewport.width, height: viewport.height },
            deviceScaleFactor: 1,
            colorScheme: theme === ScreenTheme.Default ? null : theme,
            reducedMotion: 'reduce',
            ...(storageState === null ? {} : { storageState }),
          },
          async (context) => {
            const page = await context.newPage();
            // Before the app's scripts run; its timers still run, so a page that loads through them settles.
            if (fixedTime !== undefined) await page.clock.setFixedTime(fixedTime);
            // The app's own calls, and the daemon's for 10db's dev UI: what the guard lets through.
            const calls = failedCallTracker((at) => requestAllowed(reach, at));
            watchCalls(page, calls);
            const loaded = await load(page, url);
            // Data that failed while the page loaded is judged once the page had the time to ask again.
            const { outcome, reason } = shotOutcome(appUrl, route, { ...loaded, dataError: null });
            if (outcome !== ShotOutcome.Clean && outcome !== ShotOutcome.Overlay) {
              return { ...failed(reason ?? '', loaded.landedUrl), outcome };
            }
            const settled = await settle(page, clock, {
              readySelector,
              budgetMs: settleMs,
              viewport,
              signal,
              calls,
            });
            // An SPA can send the browser to sign-in after navigation has already succeeded.
            const landed = (): Shot | null => {
              const landedUrl = page.url();
              const final = shotOutcome(appUrl, route, { ...loaded, landedUrl });
              return final.outcome === outcome
                ? null
                : { ...failed(final.reason ?? '', landedUrl), outcome: final.outcome };
            };
            const moved = landed();
            if (moved !== null) return moved;
            const kept = keepPage
              ? await pageKept(page)
              : { fullPng: null, ariaText: null, liveBoxes: [] };
            if (keepPage) {
              const changed = landed();
              if (changed !== null) return changed;
            }
            return {
              outcome,
              png: settled.png,
              width: viewport.width,
              height: viewport.height,
              landedUrl: loaded.landedUrl,
              overlayText: outcome === ShotOutcome.Overlay ? loaded.overlayText : null,
              reason: null,
              cameraFailed: false,
              settled: settled.reason === null,
              settleReason: settled.reason,
              motionCells: settled.motionCells,
              ...kept,
            };
          },
        ),
      );
      try {
        const result = await shot;
        if (reach.held !== undefined && !(await reach.held())) return failed(APP_NOT_HELD_PROBLEM);
        return result;
      } catch (error) {
        if (error instanceof SignInError) return failed(APP_NOT_HELD_PROBLEM);
        if (error instanceof DeadlineError) return failed(`the page ${settleLine}`, null, true);
        if (error instanceof BrowserStuckError) {
          return failed('the page would not close, so the browser was closed', null, true);
        }
        throw error;
      }
    },

    async crop({ appUrl, url, viewport, dpr, cookies, selector, area, signal }) {
      const none = (reason: string) => ({ png: null, reason });
      const ratio = Math.min(CROP_DPR_MAX, Math.max(1, dpr));
      // Playwright reads an engine per part of a selector split on `>>`, so any `>>` could leave CSS.
      if (selector.includes('>>')) return none('the selector is not CSS');
      try {
        if (new URL(url).origin !== appUrl) return none('the address is not on the app');
      } catch {
        return none('the address is not on the app');
      }
      signal.throwIfAborted();
      const cropped = host.use((browser, proxy) =>
        inContext(
          runOf(browser, proxy, { app: appUrl, daemon: null }, signal),
          {
            viewport: { width: viewport.width, height: viewport.height },
            deviceScaleFactor: ratio,
            reducedMotion: 'reduce',
          },
          async (context) => {
            // Host-only: a cookie with a `url` takes the app's host and no attribute of its own.
            await context.addCookies(
              cookies.map(({ name, value }) => ({ name, value, url: appUrl })),
            );
            const page = await context.newPage();
            const loaded = await load(page, url);
            if (loaded.error !== null) return none(loaded.error);
            let landed: string;
            try {
              landed = new URL(loaded.landedUrl ?? '').origin;
            } catch {
              return none('the page landed off the app');
            }
            if (landed !== appUrl) return none(`the page left the app's address for ${landed}`);
            if (loaded.status !== null && loaded.status >= 400) {
              return none(`the page answered ${String(loaded.status)}`);
            }
            if (loaded.overlayText !== null) return none('the page shows an error overlay');
            // A reviewer's string is only ever a CSS selector: `css=` keeps it from picking an engine.
            const target = page.locator(`css=${selector}`).first();
            let box: { x: number; y: number; width: number; height: number } | null;
            try {
              if (area === null) {
                await target.scrollIntoViewIfNeeded({ timeout: CROP_SCROLL_MS });
                box = await target.boundingBox();
              } else {
                await target.waitFor({ state: 'attached', timeout: CROP_SCROLL_MS });
                box = AreaBox.nullable().parse(
                  await page.evaluate<unknown>(showAreaScript(selector, area)),
                );
              }
            } catch {
              return none('the element was not found on the page');
            }
            if (box === null) return none('the element has no box on the page');
            // A drawn box is the picture as it was drawn.
            const room = area === null ? CROP_PADDING : 0;
            const x = Math.max(0, box.x - room);
            const y = Math.max(0, box.y - room);
            const width = Math.min(
              CROP_LONG_SIDE_MAX,
              Math.min(viewport.width, box.x + box.width + room) - x,
            );
            const height = Math.min(
              CROP_LONG_SIDE_MAX,
              Math.min(viewport.height, box.y + box.height + room) - y,
            );
            if (width < 1 || height < 1) return none('the element is out of view');
            const png = await page.screenshot({
              type: 'png',
              clip: { x, y, width, height },
              animations: 'disabled',
              caret: 'hide',
              // A large clip at a high ratio is taken at 1 pixel to a CSS one.
              scale: Math.max(width, height) * ratio > CROP_LONG_SIDE_MAX ? 'css' : 'device',
            });
            return { png: new Uint8Array(png), reason: null };
          },
        ),
      );
      try {
        return await cropped;
      } catch (error) {
        if (error instanceof DeadlineError) return none(`the page ${settleLine}`);
        if (error instanceof BrowserStuckError) {
          return none('the page would not close, so the browser was closed');
        }
        throw error;
      }
    },

    async drawHtml({ html, viewport, theme, signal }) {
      const failed = (reason: string, cameraFailed: boolean): Shot =>
        failedShot(viewport, reason, { cameraFailed });
      signal.throwIfAborted();
      const drawn = host.use((browser, proxy) =>
        inContext(
          runOf(browser, proxy, null, signal),
          {
            viewport: { width: viewport.width, height: viewport.height },
            deviceScaleFactor: 1,
            colorScheme: theme === ScreenTheme.Default ? null : theme,
            reducedMotion: 'reduce',
            // The window shows a mock-up with no script; so does the picture.
            javaScriptEnabled: false,
          },
          async (context) => {
            const page = await context.newPage();
            await page.setContent(mockupDocument(html), {
              waitUntil: 'load',
              timeout: LOAD_TIMEOUT_MS,
            });
            const png = await page.screenshot({
              type: 'png',
              animations: 'disabled',
              caret: 'hide',
              scale: 'css',
            });
            return {
              outcome: ShotOutcome.Clean,
              png: new Uint8Array(png),
              width: viewport.width,
              height: viewport.height,
              landedUrl: null,
              overlayText: null,
              reason: null,
              cameraFailed: false,
              settled: true,
              settleReason: null,
              motionCells: [],
              fullPng: null,
              ariaText: null,
              liveBoxes: [],
            } satisfies Shot;
          },
        ),
      );
      try {
        return await drawn;
      } catch (error) {
        if (error instanceof DeadlineError) return failed(`the mock-up ${settleLine}`, true);
        if (error instanceof BrowserStuckError) {
          return failed('the page would not close, so the browser was closed', true);
        }
        throw error;
      }
    },

    async signIn({ appUrl, url, signal, held }) {
      let target: URL;
      try {
        target = new URL(url, appUrl);
      } catch {
        throw new SignInError('the dev login printed no address on the app');
      }
      if (target.origin !== appUrl) {
        throw new SignInError(`the dev login's address is not on ${appUrl}`);
      }
      signal.throwIfAborted();
      // A browser may have waited in the host queue. Recheck before navigation and on every
      // proxy hop, including a same-origin redirect that Playwright's route hook never sees.
      const reach: CameraReach = { ...guardedReach(appUrl, null, signal, held), signIn: true };
      const signedIn = host.use((browser, proxy) =>
        inContext(runOf(browser, proxy, reach, signal), {}, async (context) => {
          const page = await context.newPage();
          if (reach.held !== undefined && !(await reach.held()))
            throw new SignInError(APP_NOT_HELD_PROBLEM);
          const latestStatus = documentStatus(page);
          let response: Response | null;
          try {
            response = await page.goto(target.href, {
              waitUntil: 'load',
              timeout: LOAD_TIMEOUT_MS,
            });
          } catch (error) {
            const reason = loadFailure(error);
            throw new SignInError(`the dev login's address did not load: ${reason}`, reason);
          }
          if (unanswered(response)) throw new SignInError(APP_DID_NOT_ANSWER, APP_DID_NOT_ANSWER);
          await page
            .waitForLoadState('networkidle', { timeout: SETTLE_TIMEOUT_MS })
            .catch(() => undefined);
          let landed: string;
          try {
            landed = new URL(page.url()).origin;
          } catch {
            landed = page.url();
          }
          if (landed !== appUrl) {
            throw new SignInError(`the sign-in left the app's address for ${landed}`);
          }
          const status = latestStatus() ?? response?.status() ?? null;
          if (status !== null && status >= 400) {
            throw new SignInError(
              `the dev login's address answered ${String(status)}`,
              `the app answered ${String(status)}`,
            );
          }
          // Playwright's own output, read as any file from disk is.
          return StorageState.parse(await context.storageState());
        }),
      );
      try {
        const state = await signedIn;
        if (reach.held !== undefined && !(await reach.held()))
          throw new SignInError(APP_NOT_HELD_PROBLEM);
        return state;
      } catch (error) {
        if (error instanceof DeadlineError) {
          throw new SignInError(`the dev login's address ${settleLine}`);
        }
        if (error instanceof BrowserStuckError) {
          throw new SignInError(
            "the dev login's address would not close, so the browser was closed",
          );
        }
        throw error;
      }
    },

    status: () => host.status(),
    close: () => host.close(),
  };
}
