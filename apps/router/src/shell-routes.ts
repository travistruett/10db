import {
  REVIEW_SEND_BYTES_MAX,
  REVIEW_V,
  ReviewSend,
  ShellEnterBody,
  ShellTicketBody,
  type ReviewLabel,
} from '@10db/contracts';
import { SHELL_CSS, SHELL_HTML, SHELL_JS } from '10db:shell-assets';
import { SHELL_COOKIE, sessionCookie } from './cookies';
import { doorMailHint } from './door-request';
import { appHost, originOf, shellHost, type Env, type RouterConfig } from './env';
import type { Install } from './install';
import { json, readJsonBody, refusal, type BodyRefusal } from './json-body';
import { installOf } from './label';
import { reloadPage } from './pages';
import { cookieSession } from './session-cookie';

// `<label>.<domain>`, the review shell: its three files, then `enter`, `state`, `notes` and `ticket`. The
// three POSTs need the shell's exact `Origin` and a JSON body, so the app's scripts, on their own origin,
// can't post as the reviewer.

const ENTER_BODY_MAX = 4 * 1024;
const TICKET_BODY_MAX = 1024;

function shellPolicy(appOrigin: string): string {
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "connect-src 'self'",
    `frame-src ${appOrigin}`,
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

function asset(body: string, type: string, extra: Record<string, string> = {}): Response {
  return new Response(body, {
    headers: {
      'content-type': `${type}; charset=utf-8`,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      ...extra,
    },
  });
}

function badBody(reason: BodyRefusal): Response {
  switch (reason) {
    case 'version':
      return reloadPage();
    case 'content_type':
      return refusal(415, reason);
    case 'too_large':
      return refusal(413, reason);
    case 'malformed':
      return refusal(400, reason);
  }
}

function withCookie(response: Response, setCookie: string | null): Response {
  if (setCookie !== null) response.headers.append('set-cookie', setCookie);
  return response;
}

/** The hint that notes are waiting, sent from the Worker: the install object's fetch can't reach the tunnel. */
async function hintTheMac(
  install: DurableObjectStub<Install>,
  config: RouterConfig,
  label: ReviewLabel,
): Promise<void> {
  const doorKey = await install.doorKey();
  if (doorKey !== null)
    await doorMailHint({ domain: config.domain, install: installOf(label), doorKey });
}

export async function shellRoutes(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  config: RouterConfig,
  label: ReviewLabel,
): Promise<Response> {
  const url = new URL(request.url);
  const appOrigin = originOf(config, appHost(config, label));
  const route = `${request.method} ${url.pathname}`;
  switch (route) {
    case 'GET /':
      return asset(SHELL_HTML.replaceAll('%APP_ORIGIN%', appOrigin), 'text/html', {
        'content-security-policy': shellPolicy(appOrigin),
      });
    case 'GET /shell.js':
      return asset(SHELL_JS, 'text/javascript');
    case 'GET /shell.css':
      return asset(SHELL_CSS, 'text/css');
    case 'POST /__10db/enter':
    case 'POST /__10db/notes':
    case 'POST /__10db/ticket':
    case 'GET /__10db/state':
      break;
    default:
      return refusal(404, 'not_found');
  }
  if (
    request.method === 'POST' &&
    request.headers.get('origin') !== originOf(config, shellHost(config, label))
  ) {
    return refusal(403, 'origin');
  }
  const install = env.INSTALL.get(env.INSTALL.idFromName(installOf(label)));
  if (route === 'POST /__10db/enter') {
    const body = await readJsonBody(request, ShellEnterBody, ENTER_BODY_MAX);
    if (!body.ok) return badBody(body.reason);
    const result = await install.enter(label, body.value);
    switch (result.kind) {
      case 'entered':
        return withCookie(
          json(200, { v: REVIEW_V, ticket: result.ticket, state: result.state }),
          sessionCookie(SHELL_COOKIE, result.token),
        );
      case 'ended':
        return refusal(410, 'ended');
      case 'refused':
        return refusal(
          401,
          result.error,
          result.retryAfter === null ? {} : { 'retry-after': String(result.retryAfter) },
        );
    }
  }
  const session = await cookieSession({
    headers: request.headers,
    cookie: SHELL_COOKIE,
    sessionKey: config.sessionKey,
    label,
    install,
  });
  if (session.kind === 'none') return refusal(401, 'signed_out');
  const { claims, setCookie } = session;
  if (route === 'GET /__10db/state') {
    const result = await install.state(claims);
    if (result.kind === 'ended') return refusal(410, 'ended');
    if (result.kind === 'signed_out') return refusal(401, 'signed_out');
    return withCookie(json(200, result.value), setCookie);
  }
  if (route === 'POST /__10db/ticket') {
    const body = await readJsonBody(request, ShellTicketBody, TICKET_BODY_MAX);
    if (!body.ok) return badBody(body.reason);
    const result = await install.ticket(claims);
    if (result.kind === 'ended') return refusal(410, 'ended');
    if (result.kind === 'signed_out') return refusal(401, 'signed_out');
    return withCookie(json(200, { v: REVIEW_V, ticket: result.value }), setCookie);
  }
  const body = await readJsonBody(request, ReviewSend, REVIEW_SEND_BYTES_MAX);
  if (!body.ok) return badBody(body.reason);
  const result = await install.send(claims, body.value);
  switch (result.kind) {
    case 'ok':
      // In the background: the answer never waits on the hint.
      ctx.waitUntil(hintTheMac(install, config, label).catch(() => undefined));
      return withCookie(json(200, result.value), setCookie);
    case 'over_limit':
      return refusal(429, 'over_limit');
    case 'ended':
      return refusal(410, 'ended');
    case 'signed_out':
      return refusal(401, 'signed_out');
  }
}
