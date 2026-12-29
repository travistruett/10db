/** A header map as Node hands it over: names lower-cased, a repeated header an array. */
export type HeaderMap = Readonly<Record<string, string | readonly string[] | undefined>>;

/** The cookie prefix 10db's own sessions use; the app never sees one and cannot set one. */
const TENDB_COOKIE_PREFIX = '__Host-tendb-';

const STRIPPED_PREFIXES = ['tailscale-', 'cf-', 'x-forwarded-'] as const;

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

/**
 * What a browser keeps for an origin, or for the whole host, long after the page is gone and past what the next
 * project's `open` can clear: HTTPS forced on every port, another server to ask, and where to report failures.
 */
const REMEMBERED = new Set(['strict-transport-security', 'alt-svc', 'nel', 'report-to']);

/** The dev server a preview proxies to: its loopback address, parsed once. */
export interface AppTarget {
  readonly origin: string;
  readonly host: string;
}

export function appTarget(appUrl: string): AppTarget {
  const url = new URL(appUrl);
  return { origin: url.origin, host: url.host };
}

function one(value: string | readonly string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : value?.join(', ');
}

/**
 * The headers sent on to the dev server. Host, Origin and Referer name the app's own address, so its dev-server
 * host and origin checks pass; 10db's cookie and every Tailscale-, Cf- and X-Forwarded- header are removed, so
 * neither the tailnet's identity nor the preview session reaches the project's code. `upgrade` says the request
 * is a WebSocket handshake, which keeps its `connection` and `upgrade` headers.
 */
export function proxyRequestHeaders(
  incoming: HeaderMap,
  target: AppTarget,
  upgrade: boolean,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, raw] of Object.entries(incoming)) {
    const value = one(raw);
    if (value === undefined) continue;
    if (STRIPPED_PREFIXES.some((prefix) => name.startsWith(prefix))) continue;
    if (HOP_BY_HOP.has(name) && !(upgrade && (name === 'connection' || name === 'upgrade')))
      continue;
    if (name === 'cookie') {
      const kept = withoutTendbCookies(value);
      if (kept !== '') out[name] = kept;
      continue;
    }
    out[name] = value;
  }
  out['host'] = target.host;
  if (out['origin'] !== undefined) out['origin'] = target.origin;
  if (out['referer'] !== undefined) out['referer'] = refererOn(out['referer'], target);
  return out;
}

function withoutTendbCookies(header: string): string {
  return header
    .split(';')
    .map((pair) => pair.trim())
    .filter((pair) => pair !== '' && !pair.startsWith(TENDB_COOKIE_PREFIX))
    .join('; ');
}

function refererOn(referer: string, target: AppTarget): string {
  try {
    const url = new URL(referer);
    return `${target.origin}${url.pathname}${url.search}`;
  } catch {
    return `${target.origin}/`;
  }
}

/**
 * The response headers sent back to the browser. Every project is shown on the one origin, so nothing of this one may
 * be left for the next: no answer is stored (a cached script would run in the next project's page, and
 * `Clear-Site-Data` does not reliably drop it), and what a browser remembers for an origin is removed. Hop-by-hop
 * headers are removed too, a Location on the app's own origin
 * made relative so it stays on the preview's host, and each Set-Cookie made host-only (no Domain, which would
 * name the app's loopback host) with an app's own `__Host-tendb-*` cookie dropped. An app may clear its site data,
 * as a logout does, but not the cookies: the preview session is one of them.
 */
export function proxyResponseHeaders(
  upstream: HeaderMap,
  target: AppTarget,
): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [name, raw] of Object.entries(upstream)) {
    if (raw === undefined || HOP_BY_HOP.has(name) || REMEMBERED.has(name)) continue;
    if (name === 'set-cookie') {
      const cookies = (typeof raw === 'string' ? [raw] : [...raw])
        // A cookie with no name (`=__Host-…`) is sent back as its value alone, which would read as one of 10db's.
        .filter((cookie) => !cookie.replace(/^[\s=]+/, '').startsWith(TENDB_COOKIE_PREFIX))
        .map(hostOnlyCookie);
      if (cookies.length > 0) out[name] = cookies;
      continue;
    }
    const value = one(raw);
    if (value === undefined) continue;
    if (name === 'clear-site-data') {
      const kept = withoutCookies(value);
      if (kept !== '') out[name] = kept;
      continue;
    }
    out[name] = name === 'location' ? relativeLocation(value, target) : value;
  }
  out['cache-control'] = 'no-store';
  return out;
}

function withoutCookies(clearSiteData: string): string {
  const directives = clearSiteData.split(',').map((directive) => directive.trim());
  return directives.includes('"*"')
    ? '"cache", "storage"'
    : directives.filter((directive) => directive !== '"cookies"').join(', ');
}

/** The names of this Mac an app answers to alike: a framework may redirect to one the builder did not set. */
const LOOPBACK_NAMES: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);

function isTheApp(url: URL, target: AppTarget): boolean {
  if (url.origin === target.origin) return true;
  const app = new URL(target.origin);
  return (
    url.protocol === app.protocol &&
    url.port === app.port &&
    LOOPBACK_NAMES.has(url.hostname) &&
    LOOPBACK_NAMES.has(app.hostname)
  );
}

/** A redirect to the app itself becomes a path, so the browser stays on the preview's host. */
export function relativeLocation(location: string, target: AppTarget): string {
  // A path or a relative reference is right as it is; `//host/path` names a host as a whole URL does.
  if (!/^([a-z][a-z\d+.-]*:|\/\/)/i.test(location)) return location;
  let url: URL;
  try {
    url = new URL(location, target.origin);
  } catch {
    return location;
  }
  if (!isTheApp(url, target)) return location;
  // A leading `//` in a redirect names another host, so the path keeps one slash.
  return `${url.pathname.replace(/^\/+/, '/')}${url.search}${url.hash}`;
}

export function hostOnlyCookie(cookie: string): string {
  return cookie
    .split(';')
    .filter((part, index) => index === 0 || part.trim().split('=')[0]?.toLowerCase() !== 'domain')
    .join(';');
}
