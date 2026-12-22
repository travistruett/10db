// A development app opens a socket to its framework's server to hear of changed files, and some frameworks load the
// page again and again when they can't. No socket passes a review link (the door refuses each), and a link's copy
// never changes, so the page is given one that is always about to open: nothing is sent, and nothing gives up.

/** Next's two paths for it, below any asset prefix. */
const LIVE_RELOAD_PATH = /\/_next\/(hmr|webpack-hmr)$/;
/** Vite names its own by protocol, wherever it points: at the page's host, then at the server's own port. */
const LIVE_RELOAD_PROTOCOLS: ReadonlySet<string> = new Set(['vite-hmr', 'vite-ping']);

function isLiveReload(url: unknown, protocols: unknown): boolean {
  const named: unknown[] = Array.isArray(protocols) ? protocols : [protocols];
  if (named.some((name) => typeof name === 'string' && LIVE_RELOAD_PROTOCOLS.has(name)))
    return true;
  try {
    const at = new URL(String(url), location.href);
    return at.host === location.host && LIVE_RELOAD_PATH.test(at.pathname);
  } catch {
    return false;
  }
}

/** A socket that stays connecting until it is closed, and says nothing. */
class QuietSocket extends EventTarget {
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;
  readonly url: string;
  readonly protocol = '';
  readonly extensions = '';
  readonly bufferedAmount = 0;
  binaryType: BinaryType = 'blob';
  readyState = 0;
  onopen: unknown = null;
  onmessage: unknown = null;
  onerror: unknown = null;
  onclose: unknown = null;

  constructor(url: string) {
    super();
    this.url = url;
  }

  send(): void {
    // Nobody is there to hear it.
  }

  close(): void {
    this.readyState = this.CLOSED;
  }
}

/** Gives the page a quiet socket in place of its framework's live reload; every other one is the browser's own. */
export function quietLiveReload(): void {
  window.WebSocket = new Proxy(window.WebSocket, {
    construct(target, args: unknown[], newTarget): object {
      const [url, protocols] = args;
      return isLiveReload(url, protocols)
        ? new QuietSocket(String(url))
        : (Reflect.construct(target, args, newTarget) as object);
    },
  });
}
