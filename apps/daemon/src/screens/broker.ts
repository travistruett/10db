import { randomBytes, randomUUID } from 'node:crypto';
import type {
  ChatId,
  ProjectId,
  ScreenImageInput,
  ScreenName,
  ScreenRenderRequest,
  ShapeId,
  TaskId,
} from '@10db/contracts';
import { sameToken } from '../same-token';

// Shape spec §5.5. The daemon cannot draw a screen: only the app's window can. The broker is the
// rendezvous. A session's `see_screen` call becomes a request; the window asks for work by long-
// polling `POST /screens/claim`, draws the screen in a hidden frame, and answers with the picture or
// a reason it could not. Nothing here is stored: a request lives in memory until it is answered, so
// asking for a screen writes no row.
//
// More than one window may ask: this Mac's own, which is hidden at login, and a paired laptop's. A hidden
// window can only refuse, so a request goes to a visible (or silent) window first. With only hidden ones
// asking, it is held for the grace, and for as long as a visible window is drawing another request, so the
// visible window's next ask takes it; only then does a hidden window get it.

/** How long a request waits for a visible window's ask before a hidden window may take it. */
export const VISIBLE_WINDOW_GRACE_MS = 3_000;

export interface ScreenSpec {
  readonly shapeId: ShapeId;
  readonly projectId: ProjectId;
  readonly screen: ScreenName;
  readonly taskId?: TaskId;
  /** The asking session's chat, for the plan screen. */
  readonly chatId?: ChatId;
  readonly width: number;
  readonly height: number;
}

type ScreenOutcome =
  | { readonly ok: true; readonly image: ScreenImageInput }
  | { readonly ok: false; readonly reason: string };

export interface ScreenBrokerOptions {
  /** How long a window's ask waits for work before answering empty and asking again. */
  readonly claimWaitMs?: number;
  /** How long a request waits for its picture, from the moment it is made. */
  readonly renderTimeoutMs?: number;
  /** How recently a window must have asked for work for a request to be worth making. */
  readonly rendererFreshMs?: number;
}

/** A window's ask for work: whether it is in sight, and which window it is. */
export interface ScreenAsk {
  readonly visible: boolean;
  /** The asking window, as the API knows it: this Mac's, or a paired device's. */
  readonly window?: string;
}

export interface ScreenBroker {
  /** Asks the window to draw `spec` and answers with its picture, or why there is none. */
  request(spec: ScreenSpec): Promise<ScreenOutcome>;
  /**
   * The window's ask: the next request, or null once the wait ends or `signal` aborts. `ask` says whether
   * the window is in sight; a window that says nothing is taken as one that is. `ask.window` names the
   * asker: a window draws one request at a time and asks again only once it has answered, so an ask from a
   * window still holding an unanswered request means the answer that carried it never arrived, and that
   * request is handed out again.
   */
  claim(signal?: AbortSignal, ask?: ScreenAsk): Promise<ScreenRenderRequest | null>;
  /**
   * Puts a claimed request back for the next window to ask, when the window it went to can't take it (its
   * device was revoked as it was handed over); false for one already answered.
   */
  release(id: string): boolean;
  /** The window's picture for a request; false for one already answered or never made. */
  deliver(id: string, image: ScreenImageInput): boolean;
  /** The window's reason it could not draw a request; false for one already answered. */
  refuse(id: string, reason: string): boolean;
  /** Whether `token` belongs to a request that is still open. */
  tokenValid(token: string): boolean;
}

const Claimed = { No: 'no', Visible: 'visible', Hidden: 'hidden' } as const;
type Claimed = (typeof Claimed)[keyof typeof Claimed];

interface Open {
  readonly request: ScreenRenderRequest;
  readonly settle: (outcome: ScreenOutcome) => void;
  claimed: Claimed;
  /** The window it was handed to, when that window named itself. */
  claimedBy: string | undefined;
  /** Whether a hidden window may take it: the grace has passed with no visible ask. */
  graceOver: boolean;
  grace: ReturnType<typeof setTimeout> | undefined;
}

interface Waiter {
  readonly visible: boolean;
  readonly window: string | undefined;
  readonly resolve: (request: ScreenRenderRequest | null) => void;
}

const second = (ms: number): string => String(Math.round(ms / 100) / 10).replace(/\.0$/, '');

export function createScreenBroker(options: ScreenBrokerOptions = {}): ScreenBroker {
  const claimWaitMs = options.claimWaitMs ?? 25_000;
  const renderTimeoutMs = options.renderTimeoutMs ?? 20_000;
  const rendererFreshMs = options.rendererFreshMs ?? 40_000;

  const open = new Map<string, Open>();
  const waiters: Waiter[] = [];
  let lastAsk = Number.NEGATIVE_INFINITY;

  const startGrace = (entry: Open): void => {
    entry.graceOver = false;
    clearTimeout(entry.grace);
    entry.grace = setTimeout(() => {
      entry.grace = undefined;
      entry.graceOver = true;
      hand();
    }, VISIBLE_WINDOW_GRACE_MS);
  };

  /** A claimed request back among those waiting for a window, held for a visible ask as a new one is. */
  const putBack = (entry: Open): void => {
    entry.claimed = Claimed.No;
    entry.claimedBy = undefined;
    startGrace(entry);
  };

  /** The oldest request a waiter may take, and the oldest waiter that may take it. */
  const nextPair = (): { readonly entry: Open; readonly at: number } | null => {
    const visible = waiters.findIndex((w) => w.visible);
    const hidden = waiters.findIndex((w) => !w.visible);
    const drawing = [...open.values()].some((o) => o.claimed === Claimed.Visible);
    for (const entry of open.values()) {
      if (entry.claimed !== Claimed.No) continue;
      if (visible >= 0) return { entry, at: visible };
      if (hidden >= 0 && entry.graceOver && !drawing) return { entry, at: hidden };
    }
    return null;
  };

  function hand(): void {
    for (let pair = nextPair(); pair !== null; pair = nextPair()) {
      const [waiter] = waiters.splice(pair.at, 1);
      if (waiter === undefined) return;
      pair.entry.claimed = waiter.visible ? Claimed.Visible : Claimed.Hidden;
      pair.entry.claimedBy = waiter.window;
      clearTimeout(pair.entry.grace);
      waiter.resolve(pair.entry.request);
    }
  }

  return {
    request(spec) {
      if (waiters.length === 0 && Date.now() - lastAsk > rendererFreshMs)
        return Promise.resolve({
          ok: false,
          reason:
            "10db's window isn't open, so there is nothing to draw the screen in. Ask the builder to open 10db and try again.",
        });
      const id = randomUUID();
      const request: ScreenRenderRequest = {
        id,
        screen: spec.screen,
        projectId: spec.projectId,
        ...(spec.taskId === undefined ? {} : { taskId: spec.taskId }),
        shapeId: spec.shapeId,
        ...(spec.chatId === undefined ? {} : { chatId: spec.chatId }),
        width: spec.width,
        height: spec.height,
        token: randomBytes(24).toString('base64url'),
      };
      return new Promise<ScreenOutcome>((resolve) => {
        const timer = setTimeout(() => {
          settle({
            ok: false,
            reason: `10db's window didn't answer in ${second(renderTimeoutMs)} s, so the screen was not drawn. Try again.`,
          });
        }, renderTimeoutMs);
        const settle = (outcome: ScreenOutcome): void => {
          clearTimeout(timer);
          clearTimeout(entry.grace);
          open.delete(id);
          // A visible window has finished drawing: what it held back waits a grace for its next ask.
          if (entry.claimed === Claimed.Visible)
            for (const held of open.values()) if (held.claimed === Claimed.No) startGrace(held);
          resolve(outcome);
        };
        const entry: Open = {
          request,
          settle,
          claimed: Claimed.No,
          claimedBy: undefined,
          graceOver: false,
          grace: undefined,
        };
        open.set(id, entry);
        startGrace(entry);
        hand();
      });
    },

    claim(signal, ask) {
      lastAsk = Date.now();
      return new Promise<ScreenRenderRequest | null>((resolve) => {
        if (signal?.aborted === true) {
          resolve(null);
          return;
        }
        // This window's own request is still unanswered, so the answer that carried it was lost: put it back.
        if (ask?.window !== undefined)
          for (const entry of open.values()) if (entry.claimedBy === ask.window) putBack(entry);
        const waiter: Waiter = {
          visible: ask?.visible ?? true,
          window: ask?.window,
          resolve: (request) => {
            clearTimeout(timer);
            signal?.removeEventListener('abort', onAbort);
            lastAsk = Date.now();
            resolve(request);
          },
        };
        const leave = (): void => {
          const at = waiters.indexOf(waiter);
          if (at >= 0) waiters.splice(at, 1);
          waiter.resolve(null);
        };
        const timer = setTimeout(leave, claimWaitMs);
        const onAbort = (): void => {
          leave();
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        waiters.push(waiter);
        hand();
      });
    },

    release(id) {
      const entry = open.get(id);
      if (entry === undefined) return false;
      putBack(entry);
      hand();
      return true;
    },

    deliver(id, image) {
      const entry = open.get(id);
      if (entry === undefined) return false;
      entry.settle({ ok: true, image });
      return true;
    },

    refuse(id, reason) {
      const entry = open.get(id);
      if (entry === undefined) return false;
      entry.settle({ ok: false, reason });
      return true;
    },

    tokenValid(token) {
      return [...open.values()].some((o) => sameToken(token, o.request.token));
    },
  };
}
