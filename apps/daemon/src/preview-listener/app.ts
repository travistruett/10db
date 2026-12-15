import { randomBytes } from 'node:crypto';
import type { ProjectId } from '@10db/contracts';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import {
  AuthVerdict,
  Credential,
  PREVIEW_ENTER_PATH,
  authorize,
  previewRouteClassOf,
} from '../api';
import { Listener, type ListenerAllowlists } from '../listeners';
import { SESSION_IDLE_MS, type PreviewSession, type PreviewSessions } from './sessions';

/** The session's cookie. `__Host-` makes the browser keep it to this host, over HTTPS, at the root, with no Domain. */
export const PREVIEW_COOKIE = '__Host-tendb-preview';

/** What a browser is told to forget when a project's page is opened: the cookies and storage of this origin. */
const CLEAR_SITE_DATA = '"cookies", "storage"';

export interface PreviewAppDeps {
  readonly sessions: PreviewSessions;
  /** The Host and Origin the listener answers to; null while sharing has no tailnet name, which answers 503. */
  readonly allowlists: () => ListenerAllowlists | null;
  /**
   * The dev login's cookies for the project's app, as `Set-Cookie` values, set beside the session's own on
   * `enter` so the page lands signed in. Empty for a project with no dev login.
   */
  readonly loginCookies: (projectId: ProjectId) => Promise<readonly string[]>;
  /** A request is about to be proxied for the session: the project's app is being looked at, so its hold renews. */
  readonly renewHold: (session: PreviewSession) => void;
  /** Answers a request the session may make: the project's app. Only this ever sees a path that is not 10db's. */
  readonly forward: (request: Request, session: PreviewSession) => Promise<Response>;
}

interface PreviewEnv {
  Variables: { session: PreviewSession | null };
}

/** The value of one cookie in a request's `Cookie` header; undefined when it is not sent. */
function sessionCookie(header: string | undefined): string | undefined {
  if (header === undefined) return undefined;
  for (const part of header.split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === PREVIEW_COOKIE) return part.slice(at + 1).trim();
  }
  return undefined;
}

/** A route as a header value: percent-encoded, since a header holds no character past Latin-1. */
function locationOf(route: string): string {
  try {
    return encodeURI(route);
  } catch {
    return '/';
  }
}

const TICKET_SHAPE = /^[A-Za-z0-9_-]{16,64}$/;
const ENTER_BODY_LIMIT_BYTES = 4096;

/**
 * The preview listener's app. It mounts no route of the API: the only paths that are 10db's are `/__10db/open`
 * and `/__10db/enter`, and every other request is the project's app, passed on once a session holds. It is
 * never given to the API's app, whose checks take any listener that is not Share for Main.
 */
export function createPreviewApp(deps: PreviewAppDeps): Hono<PreviewEnv> {
  const app = new Hono<PreviewEnv>();

  app.use('*', async (c, next) => {
    const lists = deps.allowlists();
    if (lists === null) return c.json({ error: 'not_shared' }, 503);
    const host = c.req.header('host');
    if (!lists.hosts.some((h) => h.toLowerCase() === host?.toLowerCase())) {
      return c.json({ error: 'misdirected' }, 421);
    }
    const origin = c.req.header('origin');
    if (origin !== undefined && !lists.origins.includes(origin)) {
      return c.json({ error: 'forbidden origin' }, 403);
    }
    return next();
  });

  app.use('*', async (c, next) => {
    // Only the session's cookie is read. A bearer, a device token or any header an API credential travels in is
    // not looked at, so none can reach a row of the matrix that passes.
    const session = deps.sessions.find(sessionCookie(c.req.header('cookie')));
    c.set('session', session);
    const route = previewRouteClassOf(c.req.method, c.req.path);
    const verdict = authorize(
      Listener.Preview,
      route,
      session === null ? Credential.None : Credential.PreviewSession,
    );
    if (verdict === AuthVerdict.NotFound) return c.json({ error: 'not_found' }, 404);
    if (verdict === AuthVerdict.Unauthorized) return c.json({ error: 'unauthorized' }, 401);
    return next();
  });

  /**
   * The first answer of the exchange: it clears the browser's site data, so a second project opened in the same
   * browser starts without the first one's cookies, and hands the ticket to `enter` in a form. The ticket is
   * read, not spent: a reload shows the page again, and `enter` is the one use.
   */
  app.get('/__10db/open', (c) => {
    const ticket = c.req.query('ticket') ?? '';
    if (!TICKET_SHAPE.test(ticket) || deps.sessions.peek(ticket) === null) {
      return c.json({ error: 'unauthorized' }, 401);
    }
    // A session this browser held for another project ends here.
    deps.sessions.end(sessionCookie(c.req.header('cookie')));
    const nonce = randomBytes(16).toString('base64');
    c.header('Clear-Site-Data', CLEAR_SITE_DATA);
    c.header('Cache-Control', 'no-store');
    // Not `no-referrer`: a browser sends `Origin: null` on a form post under it, which the Origin guard refuses.
    c.header('Referrer-Policy', 'same-origin');
    c.header(
      'Content-Security-Policy',
      `default-src 'none'; script-src 'nonce-${nonce}'; form-action 'self'`,
    );
    return c.html(
      `<!doctype html><meta charset="utf-8"><title>Opening</title>` +
        `<form method="post" action="${PREVIEW_ENTER_PATH}">` +
        `<input type="hidden" name="ticket" value="${ticket}">` +
        `<noscript><button>Open</button></noscript></form>` +
        `<script nonce="${nonce}">document.forms[0].submit()</script>`,
    );
  });

  /**
   * The second answer: it spends the ticket, sets the session's cookie and the dev login's, and sends the
   * browser to the route. It never clears site data, so the cookies it sets are the ones the page keeps, and it
   * never redirects to `open`, so a browser that drops them ends at a 401 and not in a loop.
   */
  app.post(
    '/__10db/enter',
    bodyLimit({
      maxSize: ENTER_BODY_LIMIT_BYTES,
      onError: (c) => c.json({ error: 'too_large' }, 413),
    }),
    async (c) => {
      const form = await c.req.parseBody().catch(() => null);
      const given = form?.['ticket'];
      const ticket = typeof given === 'string' ? given : '';
      deps.sessions.end(sessionCookie(c.req.header('cookie')));
      const entered = TICKET_SHAPE.test(ticket) ? deps.sessions.enter(ticket) : null;
      if (entered === null) return c.json({ error: 'unauthorized' }, 401);
      const headers = new Headers({
        Location: locationOf(entered.route),
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
      });
      headers.append(
        'Set-Cookie',
        `${PREVIEW_COOKIE}=${entered.session.sessionId}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${String(SESSION_IDLE_MS / 1000)}`,
      );
      for (const cookie of await deps.loginCookies(entered.session.projectId)) {
        headers.append('Set-Cookie', cookie);
      }
      return new Response(null, { status: 303, headers });
    },
  );

  // Everything else is the project's app. The matrix has already refused a request with no session.
  app.all('*', (c) => {
    const session = c.get('session');
    if (session === null) return c.json({ error: 'unauthorized' }, 401);
    deps.renewHold(session);
    return deps.forward(c.req.raw, session);
  });

  return app;
}
