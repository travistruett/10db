import { request, type IncomingHttpHeaders } from 'node:http';
import { DoorCookies } from '../review-door';

// What the daemon asks of a guest server on its loopback port: whether the link's route answers (the
// health check of review loop spec §3.5's Promotion, with §3.4's framing rule) and the cookies its
// sign-in address sets. Both speak plain HTTP to `127.0.0.1:<port>` with that as the `Host`, as the
// door does; neither leaves the Mac, so neither goes through `outboundFetch`.

/** How long one request may wait for an answer. */
const REQUEST_TIMEOUT_MS = 5_000;
/** The redirects a sign-in may take on the guest's origin. */
const MAX_REDIRECTS = 5;
const REDIRECTS: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

interface Answer {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
}

function get(
  port: number,
  path: string,
  cookie: string | null,
  options: { signal?: AbortSignal; document?: boolean } = {},
): Promise<Answer | null> {
  const { signal } = options;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (answer: Answer | null): void => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      resolve(answer);
    };
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path,
        method: 'GET',
        agent: false,
        timeout: REQUEST_TIMEOUT_MS,
        headers: {
          host: `127.0.0.1:${String(port)}`,
          ...(options.document ? { accept: 'text/html,application/xhtml+xml,*/*;q=0.8' } : {}),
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
    if (signal?.aborted === true) onAbort();
    else signal?.addEventListener('abort', onAbort, { once: true });
    req.end();
  });
}

const headerValues = (value: string | string[] | undefined): string[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

/** Whether a `frame-ancestors` source admits the origin: itself, `*`, its scheme, or a `*.` host above it. */
function admits(source: string, origin: string): boolean {
  const wanted = new URL(origin);
  const token = source.toLowerCase().replace(/\/$/, '');
  if (token === '*' || token === wanted.protocol) return true;
  if (token === origin.toLowerCase()) return true;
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
 * Why an answer of a `framing: app` build would keep the review shell from framing it; null when it
 * lets it. Any `X-Frame-Options` does; so does every policy's `frame-ancestors` that doesn't list it.
 */
export function framingProblem(headers: IncomingHttpHeaders, shellOrigin: string): string | null {
  if (headers['x-frame-options'] !== undefined)
    return 'The guest build sends X-Frame-Options, so the review shell cannot frame it; its adapter says framing: app.';
  for (const header of headerValues(headers['content-security-policy'])) {
    for (const policy of header.split(',')) {
      const directive = policy
        .split(';')
        .map((part) => part.trim().split(/\s+/))
        .find(([name]) => name?.toLowerCase() === 'frame-ancestors');
      if (directive === undefined) continue;
      if (!directive.slice(1).some((source) => admits(source, shellOrigin)))
        return `The guest build's frame-ancestors doesn't list ${shellOrigin}, so the review shell cannot frame it; its adapter says framing: app.`;
    }
  }
  return null;
}

/** An unauthenticated 401 or a sign-in page says only that the server is listening. */
export async function routeHealth(
  port: number,
  route: string,
  signal: AbortSignal,
): Promise<boolean> {
  const answer = await get(port, route, null, { signal });
  return answer !== null && answer.status < 500;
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
  readonly port: number;
  readonly route: string;
  readonly cookies: readonly string[];
  readonly framingApp: boolean;
  readonly shellOrigin: string;
  readonly signal: AbortSignal;
}): Promise<SelectedRouteHealth> {
  const origin = `http://127.0.0.1:${String(input.port)}`;
  const kept = new Map<string, string>();
  keepCookies(kept, input.cookies);
  let url = new URL(input.route, origin);
  for (let hop = 0; ; hop += 1) {
    const answer = await get(input.port, `${url.pathname}${url.search}`, sendCookies(kept), {
      signal: input.signal,
      document: true,
    });
    if (answer === null)
      return {
        ok: false,
        why: input.signal.aborted
          ? 'The selected guest route check was stopped.'
          : `The selected guest route ${input.route} did not answer after sign-in.`,
      };
    const location = answer.headers.location;
    if (REDIRECTS.has(answer.status)) {
      if (location === undefined)
        return {
          ok: false,
          why: `The selected guest route ${input.route} answered ${String(answer.status)} without a location after sign-in.`,
        };
      const next = urlOf(location, url);
      if (next === null || next.origin !== origin)
        return {
          ok: false,
          why: `The selected guest route ${input.route} redirected outside the guest after sign-in.`,
        };
      if (hop >= MAX_REDIRECTS)
        return {
          ok: false,
          why: `The selected guest route ${input.route} redirected more than ${String(MAX_REDIRECTS)} times after sign-in.`,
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
        why: `The selected guest route ${input.route} answered ${String(answer.status)} after sign-in.`,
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

/** The URL, or null for one that can't be parsed. */
function urlOf(text: string, base?: URL): URL | null {
  try {
    return new URL(text, base);
  } catch {
    return null;
  }
}

export type SignInCookies =
  | { readonly ok: true; readonly cookies: readonly string[] }
  | { readonly ok: false; readonly why: string };

/**
 * Fetches the address the sign-in command printed, on the guest's own origin, following at most 5
 * redirects that stay on it, and keeps each cookie it sets, host-only, the last of each name. The
 * cookies must pass the door's own rule, which refuses the whole table for one bad entry.
 */
export async function signInCookies(
  port: number,
  address: string,
  signal: AbortSignal,
): Promise<SignInCookies> {
  const origin = `http://127.0.0.1:${String(port)}`;
  const kept = new Map<string, string>();
  let url = urlOf(address);
  if (url === null)
    return { ok: false, why: "The guest sign-in printed an address that can't be read." };
  for (let hop = 0; ; hop += 1) {
    const answer = await get(port, `${url.pathname}${url.search}`, sendCookies(kept), { signal });
    if (answer === null) return { ok: false, why: 'The guest sign-in address did not answer.' };
    keepCookies(kept, headerValues(answer.headers['set-cookie']));
    const location = answer.headers.location;
    if (REDIRECTS.has(answer.status) && location !== undefined) {
      const next = urlOf(location, url);
      // Its words only: the address may carry a sign-in token.
      if (next === null)
        return { ok: false, why: "The guest sign-in redirected to an address that can't be read." };
      // A redirect off the guest's origin is where the sign-in ends: the daemon follows nothing else.
      if (next.origin !== origin) break;
      if (hop >= MAX_REDIRECTS)
        return {
          ok: false,
          why: `The guest sign-in redirected more than ${String(MAX_REDIRECTS)} times.`,
        };
      url = next;
      continue;
    }
    if (answer.status >= 400)
      return {
        ok: false,
        why: `The guest sign-in address answered ${String(answer.status)}.`,
      };
    break;
  }
  const parsed = DoorCookies.safeParse([...kept.values()]);
  if (!parsed.success)
    return {
      ok: false,
      // The issue's words only: a cookie's value is a credential and is never shown.
      why: `A cookie the guest sign-in set can't be served by the door: ${parsed.error.issues[0]?.message ?? 'it is refused'}.`,
    };
  return { ok: true, cookies: parsed.data };
}
