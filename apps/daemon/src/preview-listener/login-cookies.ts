import type { StorageState } from '../pictures';

const SAME_SITE = { Strict: 'Strict', Lax: 'Lax', None: 'None' } as const;

/** Printable ASCII without `;`: what a cookie's value and path can hold in a header. Anything else makes it throw. */
const HEADER_SAFE = /^[\x20-\x3a\x3c-\x7e]*$/;

/**
 * A project's kept dev login as `Set-Cookie` values for the preview origin. The cookies were made for the app on
 * localhost; here they belong to the tailnet name, so no Domain is written, and every one is Secure because the
 * page is only ever served over HTTPS. An expired cookie, or one a header can't hold, is left out, a session cookie (`expires` of -1) stays a
 * session cookie, and one named like the preview's own is never set so the login cannot shadow the session.
 */
export function loginCookieLines(
  state: StorageState | null,
  nowMs: number,
  reservedName: string,
): readonly string[] {
  if (state === null) return [];
  const lines: string[] = [];
  for (const cookie of state.cookies) {
    if (cookie.name === reservedName || !/^[^=\s]+$/.test(cookie.name)) continue;
    if (![cookie.name, cookie.value, cookie.path].every((part) => HEADER_SAFE.test(part))) continue;
    const parts = [`${cookie.name}=${cookie.value}`, `Path=${cookie.path}`];
    if (cookie.expires > 0) {
      const maxAge = Math.floor(cookie.expires - nowMs / 1000);
      if (maxAge <= 0) continue;
      parts.push(`Max-Age=${String(maxAge)}`);
    }
    parts.push('Secure');
    if (cookie.httpOnly) parts.push('HttpOnly');
    // SameSite=None needs Secure, which every cookie here has.
    parts.push(`SameSite=${SAME_SITE[cookie.sameSite]}`);
    lines.push(parts.join('; '));
  }
  return lines;
}
