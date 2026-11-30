import { ScreenRefusalInput, ScreenRenderRequest } from '@10db/contracts';
import { useEffect } from 'react';
import { readJson, type DaemonClient } from '../daemon/client';
import { useDaemon } from '../daemon/provider';
import { captureFrame } from './capture-frame';
import { drawScreen, WINDOW_HIDDEN, type DrawResult } from './draw-screen';

// Shape spec §5.5. The window's side of `see_screen`: it asks the daemon for a screen to draw (a long
// poll that answers empty when there is none), draws it in a hidden frame and answers with the picture
// or the reason there is none. A window out of sight keeps asking, saying it is hidden, so the daemon
// hands it a screen only when no visible window would draw it; the window then refuses, at once. It
// renders nothing itself.

/** How long a frame has to load its screen. */
const LOAD_TIMEOUT_MS = 15_000;
/** How long a whole draw has, load and capture: a little inside the 20 s the daemon gives the window. */
const DRAW_BUDGET_MS = 19_000;
/** Said when the daemon will not take the window's own reason. */
const REASON_LOST = 'The window could not tell the daemon why the screen was not drawn.';
const REASON_MAX = ScreenRefusalInput.shape.reason.maxLength ?? 300;

/** A reason the daemon will take: the window does not cut its reasons, a daemon error can run long. */
function fitReason(reason: string): string {
  if (reason.length <= REASON_MAX) return reason;
  let cut = reason.slice(0, REASON_MAX - 1);
  // Not half of a surrogate pair.
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  return `${cut}…`;
}
/** How long to wait before asking again after the daemon could not be asked twice running. */
const RETRY_MS = 3_000;
/**
 * How long to wait after one failed ask. A long-poll that died may have carried a request, which the daemon
 * hands back at this window's next ask, and the request's 20 s is already running.
 */
const FIRST_RETRY_MS = 250;
/** How long one ask may take: past the daemon's 25 s wait, so only a dead connection reaches it. */
const CLAIM_DEADLINE_MS = 35_000;

const isVisible = (): boolean => document.visibilityState === 'visible';
/** Why an ask was dropped when the window hid or showed while it waited. */
const VISIBILITY_CHANGED = new Error('The window hid or showed while it waited for a screen.');

async function draw(
  request: ScreenRenderRequest,
  daemon: string,
  windowToken: string,
): Promise<DrawResult> {
  return drawScreen({
    request,
    daemon,
    windowToken,
    origin: window.location.origin,
    doc: document,
    capture: captureFrame,
    timeoutMs: LOAD_TIMEOUT_MS,
    budgetMs: DRAW_BUDGET_MS,
  });
}

async function answer(
  client: DaemonClient,
  request: ScreenRenderRequest,
  result: DrawResult,
): Promise<void> {
  const param = { requestId: request.id };
  const refuse = (reason: string) =>
    client.screens[':requestId'].refuse.$post({ param, json: { reason: fitReason(reason) } });
  if (result.ok) {
    const res = await client.screens[':requestId'].image.$post({ param, json: result.image });
    if (!res.ok)
      await refuse(
        `The daemon would not keep the picture of the screen (HTTP ${String(res.status)}).`,
      );
    return;
  }
  const res = await refuse(result.reason);
  // A refusal the daemon turns away would leave the session waiting for its own timeout.
  if (!res.ok) await refuse(REASON_LOST);
}

const wait = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });

export interface ScreenRenderHostProps {
  /** Draws one screen; the real one by default. */
  readonly draw?: (
    request: ScreenRenderRequest,
    daemon: string,
    windowToken: string,
  ) => Promise<DrawResult>;
}

export function ScreenRenderHost({ draw: drawOne = draw }: ScreenRenderHostProps) {
  const { client, connection } = useDaemon();
  const daemon = connection.url;
  const windowToken = connection.token;
  useEffect(() => {
    const stop = new AbortController();
    void (async () => {
      let failures = 0;
      while (!stop.signal.aborted) {
        // Each ask says whether the window is in sight, so the daemon asks a visible window first. A window
        // that hides or shows while it waits asks again, saying so: the daemon would otherwise hand a hidden
        // window a screen another could draw, or hold one back from this window once it is in sight.
        const visible = isVisible();
        const ask = new AbortController();
        const onVisibility = (): void => {
          if (isVisible() !== visible) ask.abort(VISIBILITY_CHANGED);
        };
        document.addEventListener('visibilitychange', onVisibility);
        // A connection that died without closing never answers: give up on it and ask again.
        const deadline = setTimeout(() => {
          ask.abort();
        }, CLAIM_DEADLINE_MS);
        // Only the wait is watched: a draw that starts goes on whatever the window does.
        const asked = (): void => {
          clearTimeout(deadline);
          document.removeEventListener('visibilitychange', onVisibility);
        };
        try {
          const res = await client.screens.claim
            .$post(
              { json: { visible } },
              { init: { signal: AbortSignal.any([stop.signal, ask.signal]) } },
            )
            .finally(asked);
          // No screen was wanted this time: ask again.
          if (res.status === 204) {
            failures = 0;
            continue;
          }
          const request = await readJson(res, ScreenRenderRequest);
          failures = 0;
          const result: DrawResult = isVisible()
            ? await drawOne(request, daemon, windowToken)
            : { ok: false, reason: WINDOW_HIDDEN };
          await answer(client, request, result);
        } catch {
          // Asked again at once, saying whether the window is in sight now.
          if (ask.signal.reason === VISIBILITY_CHANGED) continue;
          // The daemon is gone, the long-poll died, or the daemon is a version without screens. A request
          // the dead ask carried comes back at the next one, so the first retry is quick.
          failures += 1;
          await wait(failures === 1 ? FIRST_RETRY_MS : RETRY_MS, stop.signal);
        }
      }
    })();
    return () => {
      stop.abort();
    };
  }, [client, daemon, windowToken, drawOne]);
  return null;
}
