import { AuthVerdict, Credential, authorize, previewRouteClassOf } from '../api';
import { Listener, type ListenerAllowlists } from '../listeners';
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

export type Admitted =
  | { readonly ok: true; readonly session: PreviewSession | null }
  | { readonly ok: false; readonly status: 401 | 403 | 404 | 421 | 503; readonly error: string };

/** The value of the session cookie in a request's `Cookie` header; undefined when it is not sent. */
export function sessionCookie(header: string | undefined): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === PREVIEW_COOKIE) return part.slice(at + 1).trim();
  }
  return undefined;
}

const refuse = (status: Extract<Admitted, { ok: false }>['status'], error: string): Admitted => ({
  ok: false,
  status,
  error,
});

/**
 * Whether the preview listener lets a request in, a page's and a WebSocket's alike: its Host, then its Origin, then
 * whose Tailscale login it carries, then the matrix. The session's cookie is the only credential read: a bearer or
 * any header an API credential travels in is not looked at, so none can reach a row that passes.
 */
export function admit(
  deps: AdmitDeps,
  request: {
    readonly method: string;
    readonly path: string;
    readonly header: (name: string) => string | undefined;
  },
): Admitted {
  const lists = deps.allowlists();
  if (lists === null) return refuse(503, 'not_shared');
  const host = request.header('host')?.toLowerCase();
  if (!lists.hosts.some((one) => one.toLowerCase() === host)) return refuse(421, 'misdirected');
  const origin = request.header('origin');
  if (origin !== undefined && !lists.origins.includes(origin)) {
    return refuse(403, 'forbidden origin');
  }
  // Another person on the tailnet is refused, session or not. A tagged peer sends no login: the session decides.
  const login = request.header('tailscale-user-login');
  if (login !== undefined && login.toLowerCase() !== deps.hostLogin()?.toLowerCase()) {
    return refuse(403, 'forbidden');
  }
  const session = deps.sessions.find(sessionCookie(request.header('cookie')));
  const verdict = authorize(
    Listener.Preview,
    previewRouteClassOf(request.method, request.path),
    session === null ? Credential.None : Credential.PreviewSession,
  );
  switch (verdict) {
    case AuthVerdict.Pass:
      return { ok: true, session };
    case AuthVerdict.NotFound:
      return refuse(404, 'not_found');
    case AuthVerdict.Unauthorized:
      return refuse(401, 'unauthorized');
  }
}
