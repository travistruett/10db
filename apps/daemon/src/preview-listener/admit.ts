import type { IncomingMessage } from 'node:http';
import { AuthVerdict, Credential, RouteClass, authorize, previewRouteClassOf } from '../api';
import { Listener, type ListenerAllowlists } from '../listeners';
import { decodedPath } from '../preview-proxy';
import type { PreviewSession, PreviewSessions } from './sessions';

/** The session's cookie. `__Host-` makes the browser keep it to this host, over HTTPS, at the root, with no Domain. */
export const PREVIEW_COOKIE = '__Host-tendb-preview';

export interface AdmitDeps {
  readonly sessions: PreviewSessions;
  /** The Host and Origin the listener answers to; null while the pages port isn't shared, which answers 503. */
  readonly allowlists: () => ListenerAllowlists | null;
  /** The Tailscale login of this Mac. */
  readonly hostLogin: () => string | null;
}

export type RefusalStatus = 400 | 401 | 403 | 404 | 421 | 503;

export type Admitted =
  /** One of the two requests that open a session. */
  | { readonly to: 'exchange' }
  | { readonly to: 'app'; readonly session: PreviewSession }
  | { readonly to: 'nowhere'; readonly status: RefusalStatus; readonly error: string };

const refuse = (status: RefusalStatus, error: string): Admitted => ({
  to: 'nowhere',
  status,
  error,
});

/** The value of the session cookie in a request's `Cookie` header; undefined when it is not sent. */
export function sessionCookie(header: string | undefined): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === PREVIEW_COOKIE) return part.slice(at + 1).trim();
  }
  return undefined;
}

/** The path a request names, decoded once, so 10db's own paths are known however they are spelled; null for none. */
function pathOf(target: string | undefined): string | null {
  if (target === undefined || !target.startsWith('/')) return null;
  try {
    return decodedPath(new URL(`http://preview${target}`).pathname);
  } catch {
    return null;
  }
}

/**
 * Where a request on the preview listener goes, a page's and a WebSocket's alike: its Host, then its Origin, then
 * whose Tailscale login it carries, then the matrix. The session's cookie is the only credential read: a bearer or
 * any header an API credential travels in is not looked at, so none can reach a row that passes.
 */
export function admit(
  deps: AdmitDeps,
  request: Pick<IncomingMessage, 'method' | 'url' | 'headers'>,
  kind: 'page' | 'socket',
): Admitted {
  const { headers } = request;
  const lists = deps.allowlists();
  if (lists === null) return refuse(503, 'not_shared');
  const host = headers.host?.toLowerCase();
  if (!lists.hosts.some((one) => one.toLowerCase() === host)) return refuse(421, 'misdirected');
  const { origin } = headers;
  // An app that sends no referrer (`Referrer-Policy: no-referrer`) has its own forms posted with `Origin: null`; the
  // browser then vouches for them in a header no page can set.
  const own =
    origin === undefined ||
    lists.origins.includes(origin) ||
    (origin === 'null' && headers['sec-fetch-site'] === 'same-origin');
  if (!own) return refuse(403, 'forbidden origin');
  // A plain GET sends no Origin, so a page on another port of this name could load the app's scripts with the cookie.
  const site = headers['sec-fetch-site'];
  if ((site === 'same-site' || site === 'cross-site') && headers['sec-fetch-mode'] !== 'navigate') {
    return refuse(403, 'forbidden site');
  }
  // Another person on the tailnet is refused, session or not. A tagged peer sends no login: the session decides.
  const login = headers['tailscale-user-login'];
  if (login !== undefined && String(login).toLowerCase() !== deps.hostLogin()?.toLowerCase()) {
    return refuse(403, 'forbidden');
  }
  const path = pathOf(request.url);
  if (path === null) return refuse(400, 'bad_request');
  const session = deps.sessions.find(sessionCookie(headers.cookie));
  const route = previewRouteClassOf(request.method ?? 'GET', path);
  const verdict = authorize(
    Listener.Preview,
    route,
    session === null ? Credential.None : Credential.PreviewSession,
  );
  switch (verdict) {
    case AuthVerdict.NotFound:
      return refuse(404, 'not_found');
    case AuthVerdict.Unauthorized:
      return refuse(401, 'unauthorized');
    case AuthVerdict.Pass:
      if (route !== RouteClass.PreviewApp) {
        return kind === 'page' ? { to: 'exchange' } : refuse(404, 'not_found');
      }
      if (session === null) return refuse(401, 'unauthorized');
      // A service worker answers for the whole origin, which every project shares: it would answer the next `open`
      // from its cache, so no link would work again, or hand that project's ticket to this one's script.
      if (headers['service-worker'] !== undefined) return refuse(404, 'no_service_worker');
      return { to: 'app', session };
  }
}
