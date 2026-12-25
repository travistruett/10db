import { request, type IncomingHttpHeaders } from 'node:http';
import { connect } from 'node:net';
import { cutToApp, type StorageState } from '../pictures';
import { DoorCookies, LoopbackAddress } from '../review-door';

// What the daemon asks of a shared app before its door opens: which loopback address it answers at, the cookies
// its sign-in left, and whether the link's page loads and may be framed. It speaks plain HTTP to that address
// with the app's own `Host`, as the door does; nothing leaves the Mac, so nothing goes through `outboundFetch`.

/** How long one request may wait: a development server compiles a page the first time it is asked for. */
const REQUEST_TIMEOUT_MS = 60_000;
const CONNECT_TIMEOUT_MS = 2_000;
/** The redirects the link's page may take on the app's origin. */
const MAX_REDIRECTS = 5;
const REDIRECTS: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

/** Where a shared app answers: the address the door connects to, and the `Host` the app knows itself by. */
export interface AppAt {
  readonly address: LoopbackAddress;
  readonly port: number;
  readonly host: string;
}

/** The loopback address something accepts on at `port`, IPv4 first; null when neither does. */
export async function loopbackAt(port: number): Promise<LoopbackAddress | null> {
  for (const address of Object.values(LoopbackAddress)) {
    const accepted = await new Promise<boolean>((resolve) => {
      const socket = connect({ host: address, port, timeout: CONNECT_TIMEOUT_MS });
      const settle = (answer: boolean): void => {
        socket.destroy();
        resolve(answer);
      };
      socket.once('connect', () => {
        settle(true);
      });
      socket.once('timeout', () => {
        settle(false);
      });
      socket.once('error', () => {
        settle(false);
      });
    });
    if (accepted) return address;
  }
  return null;
}

interface Answer {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
}

/** A page's status and headers, asked for as a browser does; null when nothing answered in time. */
function get(
  at: AppAt,
  path: string,
  cookie: string | null,
  signal: AbortSignal,
): Promise<Answer | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (answer: Answer | null): void => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      resolve(answer);
    };
    const req = request(
      {
        host: at.address,
        port: at.port,
        path,
        method: 'GET',
        agent: false,
        timeout: REQUEST_TIMEOUT_MS,
        headers: {
          host: at.host,
          accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
          ...(cookie === null ? {} : { cookie }),
        },
      },
      (res) => {
        res.resume();
        finish({ status: res.statusCode ?? 0, headers: res.headers });
      },
    );
    const onAbort = (): void => {
      req.destroy();
      finish(null);
    };
    req.on('timeout', () => {
      req.destroy();
      finish(null);
    });
    req.on('error', () => {
      finish(null);
    });
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
    req.end();
  });
}

const headerValues = (value: string | string[] | undefined): string[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

/** Whether a `frame-ancestors` source admits the origin: itself or its host, `*`, its scheme, or a `*.` host above it. */
function admits(source: string, origin: string): boolean {
  const wanted = new URL(origin);
  const token = source.toLowerCase().replace(/\/$/, '');
  if (token === '*' || token === wanted.protocol) return true;
  // A browser lets an `http:` source match https too.
  if (token === 'http:' && wanted.protocol === 'https:') return true;
  // A host source needs no scheme.
  if (token === origin.toLowerCase() || token === wanted.host) return true;
  const wild = /^(https?:\/\/)?\*\.([a-z0-9.-]+)$/.exec(token);
  if (wild === null) return false;
  const [, scheme, parent] = wild;
  return (
    (scheme === undefined || scheme === wanted.protocol + '//') &&
    parent !== undefined &&
    wanted.hostname.endsWith(`.${parent}`)
  );
}

/**
 * Why an answer of a `framing: app` app would keep the review shell from framing it; null when it
 * lets it. Any `X-Frame-Options` does; so does every policy's `frame-ancestors` that doesn't list it.
 */
export function framingProblem(headers: IncomingHttpHeaders, shellOrigin: string): string | null {
  if (headers['x-frame-options'] !== undefined)
    return 'The app sends X-Frame-Options, so the review page cannot frame it; its adapter says framing: app.';
  for (const header of headerValues(headers['content-security-policy'])) {
    for (const policy of header.split(',')) {
      const directive = policy
        .split(';')
        .map((part) => part.trim().split(/\s+/))
        .find(([name]) => name?.toLowerCase() === 'frame-ancestors');
      if (directive === undefined) continue;
      if (!directive.slice(1).some((source) => admits(source, shellOrigin)))
        return `The app's frame-ancestors doesn't list ${shellOrigin}, so the review page cannot frame it; its adapter says framing: app.`;
    }
  }
  return null;
}

function sendCookies(kept: Map<string, string>): string | null {
  return [...kept.values()].map((value) => value.split(';')[0] ?? '').join('; ') || null;
}

function keepCookies(kept: Map<string, string>, values: readonly string[]): void {
  for (const value of values) {
    const cookie = hostOnly(value);
    kept.set(cookie.split('=')[0] ?? '', cookie);
  }
}

export type SelectedRouteHealth = { readonly ok: true } | { readonly ok: false; why: string };

/** Loads the selected route as the signed-in reviewer will, through bounded same-origin redirects. */
export async function selectedRouteHealth(input: {
  readonly at: AppAt;
  readonly route: string;
  readonly cookies: readonly string[];
  readonly framingApp: boolean;
  readonly shellOrigin: string;
  readonly signal: AbortSignal;
}): Promise<SelectedRouteHealth> {
  const origin = `http://${input.at.host}`;
  const kept = new Map<string, string>();
  keepCookies(kept, input.cookies);
  let url = new URL(input.route, origin);
  for (let hop = 0; ; hop += 1) {
    const answer = await get(
      input.at,
      `${url.pathname}${url.search}`,
      sendCookies(kept),
      input.signal,
    );
    if (answer === null)
      return {
        ok: false,
        why: input.signal.aborted
          ? 'The page check was stopped.'
          : `The page ${input.route} did not answer after sign-in.`,
      };
    const location = answer.headers.location;
    if (REDIRECTS.has(answer.status)) {
      if (location === undefined)
        return {
          ok: false,
          why: `The page ${input.route} answered ${String(answer.status)} without a location after sign-in.`,
        };
      const next = URL.parse(location, url);
      if (next === null || next.origin !== origin)
        return {
          ok: false,
          why: `The page ${input.route} redirected outside the app after sign-in.`,
        };
      if (hop >= MAX_REDIRECTS)
        return {
          ok: false,
          why: `The page ${input.route} redirected more than ${String(MAX_REDIRECTS)} times after sign-in.`,
        };
      keepCookies(kept, headerValues(answer.headers['set-cookie']));
      url = next;
      continue;
    }
    if (
      answer.status < 200 ||
      answer.status >= 300 ||
      answer.status === 204 ||
      answer.status === 205
    )
      return {
        ok: false,
        why: `The page ${input.route} answered ${String(answer.status)} after sign-in.`,
      };
    const framing = input.framingApp ? framingProblem(answer.headers, input.shellOrigin) : null;
    return framing === null ? { ok: true } : { ok: false, why: framing };
  }
}

/** A `Set-Cookie` value cut to its `name=value`; null when it has no name. */
export function cookieOf(setCookie: string): { name: string; value: string } | null {
  const pair = setCookie.split(';')[0] ?? '';
  const at = pair.indexOf('=');
  if (at < 1) return null;
  return { name: pair.slice(0, at).trim(), value: pair.slice(at + 1).trim() };
}

/** A `Set-Cookie` value without its `Domain` attribute, so the door sets it on the link's own host. */
export function hostOnly(setCookie: string): string {
  return setCookie
    .split(';')
    .filter((part, index) => index === 0 || !/^\s*domain\s*=/i.test(part))
    .join(';');
}

export type SessionCookies =
  | { readonly ok: true; readonly cookies: readonly string[] }
  | { readonly ok: false; readonly why: string };

/**
 * The sign-in the runtime's check left, as the `Set-Cookie` values the door gives a reviewer: the app's own
 * cookies, host-only. They must pass the door's own rule, which refuses the whole table for one bad entry.
 */
export function sessionCookies(session: StorageState | null, appUrl: string): SessionCookies {
  if (session === null) return { ok: true, cookies: [] };
  const kept = new Map<string, string>();
  for (const { name, value, path, httpOnly, secure, sameSite } of cutToApp(session, appUrl).cookies)
    kept.set(
      `${name};${path}`,
      [
        `${name}=${value}`,
        `Path=${path}`,
        ...(httpOnly ? ['HttpOnly'] : []),
        ...(secure ? ['Secure'] : []),
        `SameSite=${sameSite}`,
      ].join('; '),
    );
  if (kept.size === 0)
    return {
      ok: false,
      why: 'The sign-in left no cookie, so a link has nothing to sign a reviewer in with.',
    };
  const parsed = DoorCookies.safeParse([...kept.values()]);
  if (parsed.success) return { ok: true, cookies: parsed.data };
  // The issue's words only: a cookie's value is a credential and is never shown.
  return {
    ok: false,
    why: `A cookie the sign-in set can't be given to a reviewer: ${parsed.error.issues[0]?.message ?? 'it is refused'}.`,
  };
}
