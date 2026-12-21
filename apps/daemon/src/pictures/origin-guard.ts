// Workbench spec ~/Agents/notes/10db/specs/2026-11-09-10db-workbench-design.md §13: the browser that takes
// pictures reaches the app's own host and port and nothing else. The daemon's API listens on loopback
// too, on another port, and a page that reached it would do so with the builder's dev session.
//
// One exception, decision 2026-11-12-the-pictures-browser-reads-the-daemon-for-10dbs-own-ui: 10db's own
// dev UI draws nothing without the daemon, so while it is the app being shot the browser may also make
// reads of the daemon's exact origin, over the read-only dev UI token. Never a write, never a tunnel.

/** What one shot may reach: the app, and the daemon's origin while the app is 10db's own dev UI. */
export interface CameraReach {
  /** Login paths can themselves be credentials. */
  readonly signIn?: true;
  /** Recheck the runtime lease before forwarding a request or tunnel. */
  readonly held?: () => Promise<boolean>;
  readonly app: string;
  /** The daemon's origin, for 10db's own dev UI only; null for every other app. */
  readonly daemon: string | null;
}

/** The methods a read of the daemon may use: a read, its HEAD, and the CORS preflight before it. */
const DAEMON_READS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

/** The daemon's route that issues a stream ticket. */
const TICKET_PATH = '/events/ticket';

/** The port a URL reaches: its own, else its scheme's default. */
function portOf(url: URL): string {
  if (url.port !== '') return url.port;
  return url.protocol === 'https:' || url.protocol === 'wss:' ? '443' : '80';
}

function parse(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

/** Whether `url` names exactly the app's host and port, by whatever scheme. */
function sameHostAndPort(app: URL, url: URL): boolean {
  return url.hostname === app.hostname && portOf(url) === portOf(app);
}

/**
 * Whether the daemon's proxy forwards a request Chromium sent it: an absolute-form request on the app's
 * origin, a read of the daemon's origin when the shot may reach it, or a `CONNECT` (a WebSocket, or
 * `https`) to exactly the app's host and port. Nothing passes while no app is allowed (`reach` null), and
 * a request made to the proxy as if it were a server (origin-form) never does.
 */
export function proxyAllows(
  reach: CameraReach | null,
  request: { readonly method: string; readonly target: string },
): boolean {
  if (reach === null) return false;
  const app = parse(reach.app);
  if (app === null) return false;
  const method = request.method.toUpperCase();
  if (method === 'CONNECT') {
    // Authority form, `host:port`: the port is always there. It is read as written, since a URL
    // drops a scheme's default port (80) and would read none.
    const port = /:(\d+)$/.exec(request.target)?.[1];
    if (port === undefined) return false;
    const url = parse(`http://${request.target}`);
    return (
      url !== null &&
      url.username === '' &&
      url.password === '' &&
      url.pathname === '/' &&
      url.hostname === app.hostname &&
      Number(port) === Number(portOf(app))
    );
  }
  if (!/^https?:\/\//i.test(request.target)) return false;
  const url = parse(request.target);
  if (url?.username !== '' || url.password !== '') return false;
  if (url.origin === app.origin) return true;
  if (url.origin !== daemonOrigin(reach)) return false;
  // The one write: asking for a stream ticket, which only opens the stream the dev UI's token already reads.
  if (method === 'POST' && url.pathname === TICKET_PATH) return true;
  return DAEMON_READS.has(method);
}

/** The daemon's origin when the shot may read it, else null. */
function daemonOrigin(reach: CameraReach): string | null {
  return reach.daemon === null ? null : (parse(reach.daemon)?.origin ?? null);
}

/**
 * The first check, in Playwright's routing, which names what it refused in the log: the app's own
 * origin, the daemon's origin when the shot may read it (the proxy holds it to reads), a WebSocket to the
 * app's host and port, and the page's own `data:`, `blob:` and `about:blank`.
 * It never sees a redirect's next hop, so the proxy is what holds.
 */
export function requestAllowed(reach: CameraReach, raw: string): boolean {
  if (raw === 'about:blank') return true;
  const url = parse(raw);
  const app = parse(reach.app);
  if (url === null || app === null) return false;
  switch (url.protocol) {
    case 'data:':
    case 'blob:':
      return true;
    case 'http:':
    case 'https:':
      return url.origin === app.origin || url.origin === daemonOrigin(reach);
    case 'ws:':
    case 'wss:':
      return sameHostAndPort(app, url);
    default:
      return false;
  }
}
