import {
  StoryFailure,
  type AppUrl,
  type DevUiHandOff,
  type LiveBox,
  type ScreenTheme,
  type ScreenViewport,
  type StoryStep,
  type StoryStepResult,
} from '@10db/contracts';
import type { SettleReason } from './page-ready';
import type { StorageState } from './storage-state';

// Workbench spec ~/Agents/notes/10db/specs/2026-11-09-10db-workbench-design.md §10, §13: the seam between
// what takes pictures and the browser. A `PageCamera` is the only thing that touches Playwright; the
// queue, the sign-in and the service above it are built against this interface.

/** The browser's readiness; `fetching` carries a promise that settles once the pinned build is ready or refused. */
export type BrowserStatus =
  | { readonly state: 'off' | 'ready'; readonly problem: null }
  | { readonly state: 'fetching'; readonly problem: null; readonly ready: Promise<boolean> }
  | { readonly state: 'refused'; readonly problem: string };

/**
 * How a load went: the page as asked (`clean`), the page under a dev server's error overlay
 * (`overlay`), no page (`failed`, a landing off the app's origin included), another page of the app
 * (`elsewhere`, such as a sign-in page), the asked page answering 404 or 410 (`not_found`), or nothing
 * answering at the app's address at all (`no_answer`: its dev server is not running).
 */
export const ShotOutcome = {
  Clean: 'clean',
  Overlay: 'overlay',
  Failed: 'failed',
  Elsewhere: 'elsewhere',
  NotFound: 'not_found',
  NoAnswer: 'no_answer',
} as const;
export type ShotOutcome = (typeof ShotOutcome)[keyof typeof ShotOutcome];

export interface Shot {
  readonly outcome: ShotOutcome;
  /** The viewport's PNG; for `clean` and `overlay` only. */
  readonly png: Uint8Array | null;
  readonly width: number;
  readonly height: number;
  /** The page's URL after redirects, origin included. */
  readonly landedUrl: string | null;
  /** At most 4 KB of the overlay's text. */
  readonly overlayText: string | null;
  /** For `failed`: the navigation error or the status. */
  readonly reason: string | null;
  /**
   * The browser failed the load, not the app: refused, past the shot's own deadline, stuck, or given no
   * route. Such a load says nothing about the page, so it never counts as a broken preview.
   */
  readonly cameraFailed: boolean;
  /**
   * The page was ready when the picture was taken: nothing busy, nothing animating forever, its ready
   * selector showing, and two shots in a row equal. A shot that is not is still a picture, kept so the
   * retry and the post can see it, but it is never paired or sent.
   */
  readonly settled: boolean;
  /** Why it did not settle; null when it did, and for a shot that has no picture. */
  readonly settleReason: SettleReason | null;
  /** The grid cells (`picture-diff.ts`) whose pixels moved by themselves while the shot settled. */
  readonly motionCells: readonly number[];
  /**
   * The whole page as a PNG, taken just after the settled viewport shot, when the shot asked for it
   * (`ShootInput.keepPage`) and the page is at most `FULL_PAGE_MAX_HEIGHT` high; null otherwise.
   */
  readonly fullPng: Uint8Array | null;
  /** The page's aria snapshot, capped at `ARIA_TEXT_MAX_BYTES`, when the shot asked for it; null otherwise. */
  readonly ariaText: string | null;
  /** The page's live-text boxes, in document coordinates, when the shot asked for the page; empty otherwise. */
  readonly liveBoxes: readonly LiveBox[];
}

/** The tallest page kept whole; a taller one, an endless list among them, keeps its viewport shot only. */
export const FULL_PAGE_MAX_HEIGHT = 8_000;
/** The longest aria snapshot kept, in bytes. */
export const ARIA_TEXT_MAX_BYTES = 200_000;

export interface ShootInput {
  readonly held?: () => Promise<boolean>;
  readonly appUrl: AppUrl;
  readonly route: string;
  readonly viewport: ScreenViewport;
  readonly theme: ScreenTheme;
  readonly storageState: StorageState | null;
  /**
   * The daemon's address and the read-only dev UI token, handed to the page in its fragment and let
   * through to the daemon for reads, when the app is 10db's own dev UI; null for every other app.
   */
  readonly devUi: DevUiHandOff | null;
  /** The project's ready selector (a CSS selector) that says the page has loaded; absent or null when it names none. */
  readonly readySelector?: string | null;
  /** How long the page gets to become ready after it loads, before it is shot unsettled; a default when absent. */
  readonly settleMs?: number;
  /** Also keep the whole page and its aria snapshot (`Shot.fullPng`, `Shot.ariaText`): a before or an after asks for them. */
  readonly keepPage?: boolean;
  /** The page's date: it reads this one all through the shot, so relative times match between shots. Absent: the real one. */
  readonly fixedTime?: Date;
  readonly signal: AbortSignal;
}

export interface DrawInput {
  /** A mock-up's HTML, as the session wrote it. */
  readonly html: string;
  readonly viewport: ScreenViewport;
  readonly theme: ScreenTheme;
  readonly signal: AbortSignal;
}

export interface SignInInput {
  /** A copy login must still belong to its runtime after the browser has started. */
  readonly held?: () => Promise<boolean>;
  readonly appUrl: AppUrl;
  readonly url: string;
  readonly signal: AbortSignal;
}

/** One element of a page, or a box drawn in it, to be cropped out of a fresh load of the page. */
export interface CropInput {
  readonly appUrl: AppUrl;
  /** From `routeUrl(appUrl, route)`. */
  readonly url: string;
  readonly viewport: ScreenViewport;
  /** The reviewer's device pixel ratio; at most 3 is used. */
  readonly dpr: number;
  /** Host-only cookies the page is loaded with: each is added to the fresh context for `appUrl`. */
  readonly cookies: readonly { readonly name: string; readonly value: string }[];
  /** A CSS selector: it reaches the browser only as `css=<selector>`, never as another engine's. */
  readonly selector: string;
  /** A box in what the element holds, from its top left corner with nothing scrolled: the crop is then that box. */
  readonly area: { x: number; y: number; width: number; height: number } | null;
  readonly signal: AbortSignal;
}

export interface StoryInput {
  readonly held?: () => Promise<boolean>;
  readonly appUrl: AppUrl;
  /** The route the story starts on. */
  readonly route: string;
  readonly steps: readonly StoryStep[];
  /** The routes of the project's page areas: the only pages a story starts on, goes to or lands on. */
  readonly areaRoutes: readonly string[];
  readonly viewport: ScreenViewport;
  readonly theme: ScreenTheme;
  readonly storageState: StorageState | null;
  readonly devUi: DevUiHandOff | null;
  readonly fixedTime?: Date;
  /** The project's ready selector: a story may end on a page that shows it, whatever still says it is loading. */
  readonly readySelector?: string | null;
  /** A replay keeps frames; a rehearsal keeps none. */
  readonly frames: boolean;
  /** The outbound scan: true when the text must not leave the Mac. */
  readonly flagged: (text: string) => boolean;
  readonly signal: AbortSignal;
}

/** One picture of a replay: the window of the page a step acts in or ends on, with its caption below it. */
export interface StoryFrame {
  readonly png: Uint8Array;
  readonly caption: string;
}

/** How a story went. `landed` of a step is a kept route or null, never a path off the page areas. */
export interface StoryPlay {
  readonly ok: boolean;
  readonly steps: readonly StoryStepResult[];
  /** A replay that played every step: the result frame first, then one per step. Else empty. */
  readonly frames: readonly StoryFrame[];
  readonly why: StoryFailure | null;
  /** The start page landed elsewhere (a sign-in page): the service signs in once more. */
  readonly elsewhere: boolean;
  /** The browser failed, not the story: refused, past its deadline or stuck. */
  readonly cameraFailed: boolean;
}

export interface PageCamera {
  /**
   * Loads the story's start route in a fresh context, as `shoot` does, and plays its steps on it under
   * the story's own deadline (`story-player.ts`). A replay answers a frame per step, the result first.
   */
  playStory(input: StoryInput): Promise<StoryPlay>;
  shoot(input: ShootInput): Promise<Shot>;
  /**
   * Loads `url` in a fresh context under the shot's guard and answers a PNG of the element `selector`
   * names, padded and cut to the viewport; null with a reason when the page lands off the origin,
   * fails, or has no such element.
   */
  crop(input: CropInput): Promise<{ png: Uint8Array | null; reason: string | null }>;
  /**
   * Draws a mock-up's HTML under its own policy (`mockupDocument`): no script runs, nothing loads, and
   * the page reaches no address at all. A `clean` shot is the viewport's PNG.
   */
  drawHtml(input: DrawInput): Promise<Shot>;
  /**
   * Opens `url` (same origin as `appUrl`) in a fresh context, under the same guard as a shot, and
   * answers its storage state; rejects with a `SignInError` when it lands off the app's origin or fails.
   */
  signIn(input: SignInInput): Promise<StorageState>;
  /** The browser's readiness, for Settings: fetching, ready, refused (with why), off. */
  status(): BrowserStatus;
  close(): Promise<void>;
}

/**
 * Why the browser did not sign in. The message may name the address, which carries a sign-in token, so it is
 * never shown; `reason` is one of 10db's own phrases, which `laneSignInProblem` lists, or null.
 */
export class SignInError extends Error {
  override readonly name = 'SignInError';
  readonly reason: string | null;
  constructor(message: string, reason: string | null = null) {
    super(message);
    this.reason = reason;
  }
}

/** A shot that took no picture, saying why. */
export function failedShot(
  viewport: ScreenViewport,
  reason: string,
  {
    landedUrl = null,
    cameraFailed = false,
  }: { readonly landedUrl?: string | null; readonly cameraFailed?: boolean } = {},
): Shot {
  return {
    outcome: ShotOutcome.Failed,
    png: null,
    width: viewport.width,
    height: viewport.height,
    landedUrl,
    overlayText: null,
    reason,
    cameraFailed,
    settled: false,
    settleReason: null,
    motionCells: [],
    fullPng: null,
    ariaText: null,
    liveBoxes: [],
  };
}

/** A camera with no browser behind it: refused, saying why; it takes no picture and signs nothing in. */
export function refusedCamera(problem: string): PageCamera {
  const refused = (input: { readonly viewport: ScreenViewport }): Promise<Shot> =>
    Promise.resolve(failedShot(input.viewport, problem, { cameraFailed: true }));
  return {
    playStory: () =>
      Promise.resolve({
        ok: false,
        steps: [],
        frames: [],
        why: StoryFailure.BrowserOff,
        elsewhere: false,
        cameraFailed: true,
      }),
    shoot: refused,
    crop: () => Promise.resolve({ png: null, reason: problem }),
    drawHtml: refused,
    signIn: () => Promise.reject(new Error(problem)),
    status: () => ({ state: 'refused', problem }),
    close: () => Promise.resolve(),
  };
}
