import {
  PageRoute,
  ReviewCropState,
  ReviewGenerationState,
  ScreenKind,
  ScreenTheme,
  routeUrl,
  type ReviewLinkId,
  type ReviewNoteId,
} from '@10db/contracts';
import {
  getReviewLink,
  listPendingCrops,
  listReviewGenerations,
  listReviewNotes,
  setReviewNoteCrop,
  type ReviewNoteRow,
} from '@10db/db';
import type { Clock, Timer } from '../clock';
import type { StateStore } from '../events';
import type { Logger } from '../log';
import { keepScreen, type PageCamera } from '../pictures';
import { linkServes } from './door-links';

// The pictures of the elements a reviewer picked (spec 4.1 Push, pull and crops). The reviewer's selector
// and route are untrusted strings: the route is checked by `routeUrl`, the selector reaches the browser
// only as CSS, and neither is written to a log or to `task_screens`.

export interface ReviewCrops {
  /** Queues Pending notes' crops, the newest eight a link; one load at a time. */
  wake(): void;
  /** Aborts the link's load and waits for it; its Pending notes become `none`. */
  cancel(linkId: ReviewLinkId): Promise<void>;
  stop(): Promise<void>;
}

/** The newest notes of a link that keep a crop queued. */
const QUEUED_PER_LINK = 8;
/** How long a crop waits for the browser to be fetched. */
const FETCH_WAIT_MS = 60_000;
const VIEWPORT_WIDTH = { min: 320, max: 3840 } as const;
const VIEWPORT_HEIGHT = { min: 320, max: 2400 } as const;

const clamp = (value: number, range: { min: number; max: number }): number =>
  Math.min(range.max, Math.max(range.min, Math.round(value)));

/** A `Set-Cookie` value cut to its `name=value`; null when it has no name. */
function cookieOf(setCookie: string): { name: string; value: string } | null {
  const pair = setCookie.split(';')[0] ?? '';
  const at = pair.indexOf('=');
  if (at < 1) return null;
  return { name: pair.slice(0, at).trim(), value: pair.slice(at + 1).trim() };
}

interface Load {
  readonly linkId: ReviewLinkId;
  readonly abort: AbortController;
  readonly done: Promise<void>;
}

export function createReviewCrops(deps: {
  state: StateStore;
  camera: Pick<PageCamera, 'crop' | 'status'>;
  dataDir: string;
  clock: Clock;
  logger: Logger;
  /** Starts fetching the browser when it hasn't been asked for yet. */
  prepare: () => void;
}): ReviewCrops {
  const { state } = deps;
  const log = deps.logger.child({ module: 'review-crops' });
  let running: Promise<void> | null = null;
  let current: Load | null = null;
  let stopped = false;
  /** Links being cancelled: none of their notes is taken up while the cancel settles them. */
  const cancelling = new Set<ReviewLinkId>();
  const stopping = new AbortController();

  function settle(id: ReviewNoteId, crop: Parameters<typeof setReviewNoteCrop>[2]): void {
    try {
      state.write((w) => {
        setReviewNoteCrop(w, id, crop);
      });
    } catch (error) {
      // The note went with its link.
      log.warn({ note: id, err: error }, 'a review crop was not recorded');
    }
  }

  /** Waits for a browser being fetched; true when it is ready. */
  async function browserReady(signal: AbortSignal): Promise<boolean> {
    let status = deps.camera.status();
    // `off` means not asked for yet: ask, then wait as for a fetch.
    if (status.state === 'off') {
      deps.prepare();
      status = deps.camera.status();
    }
    if (status.state === 'ready') return true;
    if (status.state !== 'fetching') return false;
    const timers: Timer[] = [];
    let release: () => void = () => undefined;
    const waited = await Promise.race([
      status.ready,
      new Promise<boolean>((resolve) => {
        timers.push(
          deps.clock.setTimeout(() => {
            resolve(false);
          }, FETCH_WAIT_MS),
        );
        release = () => {
          resolve(false);
        };
        signal.addEventListener('abort', release, { once: true });
      }),
    ]);
    for (const timer of timers) timer.cancel();
    signal.removeEventListener('abort', release);
    return waited && deps.camera.status().state === 'ready';
  }

  /** One Pending note's crop; true when the load was cut short and the note is left as it was. */
  async function take(note: ReviewNoteRow, signal: AbortSignal): Promise<boolean> {
    const none = (why: string): false => {
      settle(note.id, { state: ReviewCropState.None, screenId: null });
      log.info({ note: note.id, outcome: 'none', why }, 'a review crop was not taken');
      return false;
    };
    const pick = note.pick;
    if (pick === null) return none('no pick');
    // The reviewer's route is its own: a note's `Route` is wider than a `PageRoute`.
    const route = (generationPort: number): string | null =>
      routeUrl(`http://127.0.0.1:${String(generationPort)}`, note.route);
    const serving = () => {
      const link = getReviewLink(state.db, note.linkId);
      if (link === null || !linkServes(link)) return null;
      const generation = listReviewGenerations(state.db, link.id).find(
        (row) => row.number === note.generation && row.number === link.liveGeneration,
      );
      if (generation?.state !== ReviewGenerationState.Live || generation.port === null) return null;
      return { link, generation, port: generation.port };
    };
    const before = serving();
    if (before === null) return none('the generation does not serve');
    if (route(before.port) === null) return none('the route is not on the page');
    if (!(await browserReady(signal))) return signal.aborted ? true : none('no browser');
    // The port and cookies are read again right before the load: a restart may have moved them.
    const at = serving();
    if (at === null) return none('the generation does not serve');
    const appUrl = `http://127.0.0.1:${String(at.port)}`;
    const url = routeUrl(appUrl, note.route);
    if (url === null) return none('the route is not on the page');
    const viewport = {
      width: clamp(pick.viewport.width, VIEWPORT_WIDTH),
      height: clamp(pick.viewport.height, VIEWPORT_HEIGHT),
    };
    let taken: { png: Uint8Array | null; reason: string | null };
    try {
      taken = await deps.camera.crop({
        appUrl,
        url,
        viewport,
        dpr: pick.viewport.dpr,
        cookies: at.generation.cookies.flatMap((c) => cookieOf(c) ?? []),
        selector: pick.selector,
        signal,
      });
    } catch (error) {
      if (signal.aborted) return true;
      log.warn({ note: note.id, err: error }, 'the browser failed a review crop');
      return none('the browser failed');
    }
    if (signal.aborted) return true;
    if (taken.png === null) return none('no picture');
    try {
      const kept = keepScreen(state, deps.dataDir, {
        taskId: at.link.taskId,
        turnId: null,
        kind: ScreenKind.Review,
        // The link's own route: the reviewer's never reaches `task_screens`, which a dev-UI token reads.
        route: PageRoute.safeParse(at.link.route).success ? at.link.route : '/',
        viewport,
        theme: ScreenTheme.Default,
        keptSha: null,
        png: taken.png,
      });
      if (kept === null) return none('the picture was not kept');
      settle(note.id, { state: ReviewCropState.Taken, screenId: kept.id });
      log.info({ note: note.id, outcome: 'taken' }, 'a review crop was taken');
      return false;
    } catch (error) {
      log.warn({ note: note.id, err: error }, 'a review crop was not kept');
      return none('the picture was not kept');
    }
  }

  /** The next Pending note of a serving link; a link's notes past its newest eight become `none`. */
  function next(tried: ReadonlySet<ReviewNoteId>): ReviewNoteRow | null {
    const byLink = new Map<ReviewLinkId, ReviewNoteRow[]>();
    for (const note of listPendingCrops(state.db)) {
      const held = byLink.get(note.linkId) ?? [];
      held.push(note);
      byLink.set(note.linkId, held);
    }
    for (const held of byLink.values())
      for (const old of held.splice(0, Math.max(0, held.length - QUEUED_PER_LINK)))
        settle(old.id, { state: ReviewCropState.None, screenId: null });
    for (const [linkId, held] of byLink) {
      const first = held.find((note) => !tried.has(note.id));
      if (!cancelling.has(linkId) && first !== undefined) return first;
    }
    return null;
  }

  async function drain(): Promise<void> {
    // `wake` sets `running` before this body runs: an empty queue must not clear it first.
    await Promise.resolve();
    // A note whose settling keeps failing is tried once a drain, so it can't spin the queue.
    const tried = new Set<ReviewNoteId>();
    try {
      await drainQueue(tried);
    } finally {
      running = null;
    }
  }

  async function drainQueue(tried: Set<ReviewNoteId>): Promise<void> {
    while (!stopped) {
      const note = next(tried);
      if (note === null) break;
      tried.add(note.id);
      const abort = new AbortController();
      const onStop = (): void => {
        abort.abort();
      };
      stopping.signal.addEventListener('abort', onStop, { once: true });
      const done = take(note, abort.signal)
        .then(() => undefined)
        .catch((error: unknown) => {
          log.warn({ note: note.id, err: error }, 'a review crop failed');
          // A note left Pending would be taken again at once.
          if (!abort.signal.aborted)
            settle(note.id, { state: ReviewCropState.None, screenId: null });
        });
      current = { linkId: note.linkId, abort, done };
      await done;
      current = null;
      stopping.signal.removeEventListener('abort', onStop);
    }
  }

  return {
    wake() {
      if (stopped || running !== null) return;
      running = drain();
    },
    async cancel(linkId) {
      cancelling.add(linkId);
      try {
        const load = current?.linkId === linkId ? current : null;
        load?.abort.abort();
        await load?.done;
        for (const note of listReviewNotes(state.db, linkId))
          if (note.cropState === ReviewCropState.Pending)
            settle(note.id, { state: ReviewCropState.None, screenId: null });
      } finally {
        cancelling.delete(linkId);
      }
    },
    async stop() {
      stopped = true;
      stopping.abort();
      await running;
    },
  };
}
