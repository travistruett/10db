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
 * The response headers sent back to the browser: hop-by-hop headers removed, a Location on the app's own origin
 * made relative so it stays on the preview's host, and each Set-Cookie made host-only (no Domain, which would
 * name the app's loopback host) with an app's own `__Host-tendb-*` cookie dropped.
 */
export function proxyResponseHeaders(
  upstream: HeaderMap,
  target: AppTarget,
): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [name, raw] of Object.entries(upstream)) {
    if (raw === undefined || HOP_BY_HOP.has(name)) continue;
    if (name === 'set-cookie') {
      const cookies = (typeof raw === 'string' ? [raw] : [...raw])
        .filter((cookie) => !cookie.trimStart().startsWith(TENDB_COOKIE_PREFIX))
        .map(hostOnlyCookie);
      if (cookies.length > 0) out[name] = cookies;
      continue;
    }
    const value = one(raw);
    if (value === undefined) continue;
    out[name] = name === 'location' ? relativeLocation(value, target) : value;
  }
  return out;
}

/** A redirect to the app's own origin becomes a path, so the browser stays on the preview's host. */
export function relativeLocation(location: string, target: AppTarget): string {
  let url: URL;
  try {
    url = new URL(location);
  } catch {
    return location;
  }
  if (url.origin !== target.origin) return location;
  // A leading `//` in a redirect names another host, so the path keeps one slash.
  return `${url.pathname.replace(/^\/+/, '/')}${url.search}${url.hash}`;
}

export function hostOnlyCookie(cookie: string): string {
  return cookie
    .split(';')
    .filter((part, index) => index === 0 || part.trim().split('=')[0]?.toLowerCase() !== 'domain')
    .join(';');
}
