import type { IncomingHttpHeaders } from 'node:http';
import { Framing, ServiceWorkerRule, type DoorLink } from './table';

// The preview adapter on the door's side (spec §3.4): the framing headers and the service-worker
// refusal. The picker's tag is not added here, so `Accept-Encoding` is left alone.

/** On every answer the door sends, its own and the app's. */
export const FIXED_HEADERS: readonly (readonly [string, string])[] = [
  ['Referrer-Policy', 'no-referrer'],
  ['X-Robots-Tag', 'noindex'],
];
const FIXED_NAMES = new Set(FIXED_HEADERS.map(([name]) => name.toLowerCase()));

/** A request for a service-worker script, which the project hasn't allowed. */
export function refusesServiceWorker(headers: IncomingHttpHeaders, link: DoorLink): boolean {
  if (link.adapter.serviceWorker === ServiceWorkerRule.Allow) return false;
  const value = headers['service-worker'];
  return typeof value === 'string' && value.trim().toLowerCase() === 'script';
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
 * no `X-Frame-Options` and only the shell's origin as `frame-ancestors`; then the fixed headers.
 */
export function adaptAnswerHeaders(headers: readonly string[], link: DoorLink): string[] {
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
  for (const [name, value] of FIXED_HEADERS) out.push(name, value);
  return out;
}
