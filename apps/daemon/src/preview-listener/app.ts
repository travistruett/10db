import { randomBytes } from 'node:crypto';
import type { ProjectId } from '@10db/contracts';
import type { HttpBindings } from '@hono/node-server';
import { RESPONSE_ALREADY_SENT } from '@hono/node-server/utils/response';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { PREVIEW_ENTER_PATH, PREVIEW_OPEN_PATH } from '../api';
import { proxyHttp } from '../preview-proxy';
import { PREVIEW_COOKIE, admit, sessionCookie, type AdmitDeps } from './admit';
import { OWN_PAGE_HEADERS, noAppPage, openAgainPage, startingPage } from './pages';
import { ownerOf, projectOfCookie, type PreviewSession } from './sessions';

export interface PreviewAppDeps extends AdmitDeps {
  /** Where the project's app answers, a loopback address; null for a project that shows none or is gone. */
  readonly appUrlOf: (projectId: ProjectId) => string | null;
  /**
   * The dev login's cookies for the project's app, as `Set-Cookie` values, set beside the session's own on `enter`
   * so the page lands signed in. Empty for a project with no dev login.
   */
  readonly loginCookies: (projectId: ProjectId) => readonly string[];
  /** The session is being looked at: its project's app is kept running. Answers why it last wasn't, or null. */
  readonly keepUp: (session: PreviewSession) => string | null;
}

interface PreviewEnv {
  Bindings: HttpBindings;
  Variables: { session: PreviewSession | null };
}

const TICKET_SHAPE = /^[A-Za-z0-9_-]{16,64}$/;
const ENTER_BODY_LIMIT_BYTES = 4096;
/**
 * The longest a browser keeps a cookie. The session ends on the daemon's side long before; the cookie stays so the
 * next open can tell whose site data the browser still holds.
 */
const COOKIE_MAX_AGE_S = 400 * 24 * 60 * 60;

/**
 * A route as a header value: each character past ASCII percent-encoded, since a header holds none, and the rest as
 * it came. The route is a URL's path already, so encoding its `%` again would hand the app `%2520` for a space.
 */
export function locationOf(route: string): string {
  try {
    return route.replace(/[^\p{ASCII}]/gu, encodeURIComponent);
  } catch {
    // Half of a surrogate pair names no character.
    return '/';
  }
}

/** Whether a browser asked for a page, rather than a script, a picture or data. */
const wantsPage = (c: Pick<Context, 'req'>): boolean =>
  c.req.header('accept')?.includes('text/html') === true;

/** The refusal of a request with no session: a page a person can act on where one was asked for. */
const unauthorized = (c: Pick<Context, 'req'>): Response =>
  wantsPage(c)
    ? new Response(openAgainPage(), { status: 401, headers: OWN_PAGE_HEADERS })
    : Response.json({ error: 'unauthorized' }, { status: 401 });

/**
 * The preview listener's app. It mounts no route of the API: the only paths that are 10db's are `/__10db/open` and
 * `/__10db/enter`, and every other request is the project's app, passed on once a session holds. It is never given
 * to the API's app, whose checks take any listener that is not Share for Main.
 */
export function createPreviewApp(deps: PreviewAppDeps): Hono<PreviewEnv> {
  const app = new Hono<PreviewEnv>();

  app.use('*', async (c, next) => {
    const admitted = admit(deps, {
      method: c.req.method,
      path: c.req.path,
      header: (name) => c.req.header(name),
    });
    if (!admitted.ok) {
      return admitted.status === 401
        ? unauthorized(c)
        : c.json({ error: admitted.error }, admitted.status);
    }
    c.set('session', admitted.session);
    return next();
  });

  /**
   * The first answer of the exchange. The browser is told to forget this origin's cookies and storage, which every
   * project shares, unless its cookie says it last held this same project's. The ticket is read, not spent: a reload
   * shows the page again, and `enter` is the one use.
   */
  app.get(PREVIEW_OPEN_PATH, (c) => {
    const ticket = c.req.query('ticket') ?? '';
    const wanted = TICKET_SHAPE.test(ticket) ? deps.sessions.peek(ticket) : null;
    if (wanted === null) return unauthorized(c);
    const held = sessionCookie(c.req.header('cookie'));
    // Ended here and not only on `enter`, which no longer sees the cookie once it is cleared.
    deps.sessions.end(held);
    if (held === undefined || projectOfCookie(held) !== wanted.projectId) {
      c.header('Clear-Site-Data', '"cookies", "storage"');
    }
    const nonce = randomBytes(16).toString('base64');
    c.header('Cache-Control', 'no-store');
    // Not `no-referrer`: a browser sends `Origin: null` on a form post under it, which the Origin guard refuses.
    c.header('Referrer-Policy', 'same-origin');
    c.header(
      'Content-Security-Policy',
      `default-src 'none'; script-src 'nonce-${nonce}'; form-action 'self'; frame-ancestors 'none'`,
    );
    // The ticket passed TICKET_SHAPE, so it can close no attribute.
    return c.html(
      `<!doctype html><meta charset="utf-8"><title>Opening</title>` +
        `<form method="post" action="${PREVIEW_ENTER_PATH}">` +
        `<input type="hidden" name="ticket" value="${ticket}">` +
        `<noscript><button>Open</button></noscript></form>` +
        `<script nonce="${nonce}">document.forms[0].submit()</script>`,
    );
  });

  /**
   * The second answer: it spends the ticket, sets the session's cookie and the dev login's, and sends the browser to
   * the route. It never clears site data, so the cookies it sets are the ones the page keeps, and it never redirects
   * to `open`, so a browser that drops them ends at a 401 and not in a loop.
   */
  app.post(
    PREVIEW_ENTER_PATH,
    bodyLimit({
      maxSize: ENTER_BODY_LIMIT_BYTES,
      onError: (c) => c.json({ error: 'too_large' }, 413),
    }),
    async (c) => {
      const given = (await c.req.parseBody().catch(() => null))?.['ticket'];
      const entered =
        typeof given === 'string' && TICKET_SHAPE.test(given) ? deps.sessions.enter(given) : null;
      if (entered === null) return unauthorized(c);
      deps.sessions.end(sessionCookie(c.req.header('cookie')));
      const headers = new Headers({
        Location: locationOf(entered.route),
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
      });
      headers.append(
        'Set-Cookie',
        `${PREVIEW_COOKIE}=${entered.session.sessionId}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${String(COOKIE_MAX_AGE_S)}`,
      );
      for (const cookie of deps.loginCookies(entered.session.projectId)) {
        headers.append('Set-Cookie', cookie);
      }
      return new Response(null, { status: 303, headers });
    },
  );

  // Everything else is the project's app. The matrix has already refused a request with no session.
  app.all('*', (c) => {
    const session = c.get('session');
    if (session === null) return unauthorized(c);
    const appUrl = deps.appUrlOf(session.projectId);
    if (appUrl === null) return c.body(noAppPage(), 404, OWN_PAGE_HEADERS);
    const why = deps.keepUp(session);
    const { incoming, outgoing } = c.env;
    // An answer can stay open for hours (a stream of events), so it ends with the session too.
    outgoing.once(
      'close',
      deps.sessions.socketsOf(session).add(ownerOf(session), {
        close: () => {
          outgoing.destroy();
        },
      }),
    );
    proxyHttp(incoming, outgoing, {
      appUrl,
      ...(wantsPage(c) && c.req.method === 'GET'
        ? { noAnswer: { headers: OWN_PAGE_HEADERS, page: startingPage(why) } }
        : {}),
    });
    return RESPONSE_ALREADY_SENT;
  });

  return app;
}
