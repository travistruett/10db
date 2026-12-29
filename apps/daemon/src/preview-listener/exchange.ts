import { randomBytes } from 'node:crypto';
import type { ProjectId } from '@10db/contracts';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { PREVIEW_ENTER_PATH, PREVIEW_OPEN_PATH } from '../api';
import { PREVIEW_COOKIE, sessionCookie } from './admit';
import { refusal } from './pages';
import type { PreviewSessions } from './sessions';

export interface ExchangeDeps {
  readonly sessions: PreviewSessions;
  /**
   * The dev login's cookies for the project's app, as `Set-Cookie` values, set beside the session's own on `enter`
   * so the page lands signed in. Empty for a project with no dev login.
   */
  readonly loginCookies: (projectId: ProjectId) => readonly string[];
}

const TicketInput = z.object({ ticket: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/) });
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

const unauthorized = (accept: string | undefined): Response => {
  const { status, headers, body } = refusal(accept, 401, 'unauthorized');
  return new Response(body, { status, headers });
};

/** The two answers that open a session. `admit` has already checked the request; nothing else reaches this app. */
export function createExchange(deps: ExchangeDeps): Hono {
  const app = new Hono();

  /**
   * The first answer of the exchange. The browser is told to forget this origin's cookies and storage, which every
   * project shares, unless its cookie says it last held this same project's. The ticket is read, not spent: a reload
   * shows the page again, and `enter` is the one use.
   */
  app.get(PREVIEW_OPEN_PATH, (c) => {
    const given = TicketInput.safeParse(c.req.query());
    const wanted = given.success ? deps.sessions.peek(given.data.ticket) : null;
    if (!given.success || wanted === null) return unauthorized(c.req.header('accept'));
    const held = sessionCookie(c.req.header('cookie'));
    // Ended here and not only on `enter`, which no longer sees the cookie once it is cleared.
    deps.sessions.end(held);
    if (deps.sessions.projectOf(held) !== wanted.projectId) {
      c.header('Clear-Site-Data', '"cookies", "storage"');
    }
    const nonce = randomBytes(16).toString('base64');
    c.header('Cache-Control', 'no-store');
    // Not `no-referrer`: a browser sends `Origin: null` on a form post under it.
    c.header('Referrer-Policy', 'same-origin');
    c.header(
      'Content-Security-Policy',
      `default-src 'none'; script-src 'nonce-${nonce}'; form-action 'self'; frame-ancestors 'none'`,
    );
    // The ticket passed its schema, so it can close no attribute.
    return c.html(
      `<!doctype html><meta charset="utf-8"><title>Opening</title>` +
        `<form method="post" action="${PREVIEW_ENTER_PATH}">` +
        `<input type="hidden" name="ticket" value="${given.data.ticket}">` +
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
      const given = TicketInput.safeParse(await c.req.parseBody().catch(() => null));
      const entered = given.success ? deps.sessions.enter(given.data.ticket) : null;
      if (entered === null) return unauthorized(c.req.header('accept'));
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

  return app;
}
