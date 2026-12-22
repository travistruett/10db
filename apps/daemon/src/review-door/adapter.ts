import type { IncomingHttpHeaders } from 'node:http';
import { Framing, PickerRule, ServiceWorkerRule, type DoorLink } from './table';

// The preview adapter on the door's side (spec §3.4): the framing headers, the service-worker refusal,
// the browser policy and the request headers the picker's tag needs.

/**
 * On every answer the door sends, its own and the app's. `same-origin` tells other sites as little as `no-referrer`
 * does, and keeps `Origin` on a form the app's page posts to itself, which many apps refuse without.
 */
export const FIXED_HEADERS: readonly (readonly [string, string])[] = [
  ['Referrer-Policy', 'same-origin'],
  ['X-Robots-Tag', 'noindex'],
];
const FIXED_NAMES = new Set(FIXED_HEADERS.map(([name]) => name.toLowerCase()));

/** A request for a service-worker script, which the project hasn't allowed. */
export function refusesServiceWorker(headers: IncomingHttpHeaders, link: DoorLink): boolean {
  if (link.adapter.serviceWorker === ServiceWorkerRule.Allow) return false;
  const value = headers['service-worker'];
  return typeof value === 'string' && value.trim().toLowerCase() === 'script';
}

/** Whether the script on this link's pages lets the reviewer pick an element. */
export function injectsPicker(link: DoorLink): boolean {
  return link.adapter.picker === PickerRule.Inject;
}

/** A request for a page: a navigation or a frame, or one that names `text/html` and says no more. */
export function asksForDocument(headers: IncomingHttpHeaders): boolean {
  const dest = headers['sec-fetch-dest'];
  if (typeof dest === 'string') return dest === 'document' || dest === 'iframe';
  const accept = headers.accept;
  return typeof accept === 'string' && accept.toLowerCase().includes('text/html');
}

/**
 * The second policy every answer piped from the app carries: its own origin and the link's hosts for
 * what a page loads and calls. It only tightens the app's policy. It is a guard against a careless
 * build, not a boundary: a page can still navigate the frame to another site. It names no
 * `frame-ancestors`; framing stays the adapter's.
 */
export function browserPolicy(link: DoorLink): string {
  const hosts = link.browserHosts.map((host) => `https://${host}`);
  const list = (...own: string[]): string => [...own, ...hosts].join(' ');
  return [
    `default-src ${list("'self'", "'unsafe-inline'", "'unsafe-eval'", 'data:', 'blob:')}`,
    `connect-src ${list("'self'")}`,
    "form-action 'self'",
  ].join('; ');
}

/**
 * A CSP value with every `frame-ancestors` directive naming only `origin`. One value may hold
 * several policies joined by commas; each is rewritten.
 */
function reframed(value: string, origin: string): { policy: string; had: boolean } {
  let had = false;
  const policies = value.split(',').map((policy) =>
    policy
      .split(';')
      .map((directive) => {
        const name = directive.trim().split(/\s+/)[0]?.toLowerCase();
        if (name !== 'frame-ancestors') return directive;
        had = true;
        return ` frame-ancestors ${origin}`;
      })
      .join(';')
      .trim(),
  );
  return { policy: policies.join(', '), had };
}

/**
 * The app's answer headers, as `[name, value, …]`, adapted for the link: with `framing: rewrite`
 * no `X-Frame-Options` and only the shell's origin as `frame-ancestors`; then, for an answer piped from
 * the app (`guest`), the browser policy; then the fixed headers.
 */
export function adaptAnswerHeaders(
  headers: readonly string[],
  link: DoorLink,
  guest = false,
): string[] {
  const out: string[] = [];
  const rewrite = link.adapter.framing === Framing.Rewrite;
  let framed = false;
  for (let i = 0; i + 1 < headers.length; i += 2) {
    const name = headers[i] ?? '';
    let value = headers[i + 1] ?? '';
    const lower = name.toLowerCase();
    if (FIXED_NAMES.has(lower)) continue;
    if (rewrite && lower === 'x-frame-options') continue;
    if (rewrite && lower === 'content-security-policy') {
      const next = reframed(value, link.shellOrigin);
      value = next.policy;
      framed ||= next.had;
    }
    out.push(name, value);
  }
  if (rewrite && !framed)
    out.push('Content-Security-Policy', `frame-ancestors ${link.shellOrigin}`);
  if (guest) out.push('Content-Security-Policy', browserPolicy(link));
  for (const [name, value] of FIXED_HEADERS) out.push(name, value);
  return out;
}
