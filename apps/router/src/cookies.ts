// The two session cookies, one per host: the shell's and the app's. Both carry the session token, are
// host-only (`__Host-`), and are never sent on to the Mac.

export const SHELL_COOKIE = '__Host-tendb-review';
export const PREVIEW_COOKIE = '__Host-tendb-preview';
const OWN_PREFIX = '__Host-tendb-';

export function readCookie(headers: Headers, name: string): string | null {
  for (const part of (headers.get('cookie') ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return null;
}

export function sessionCookie(name: string, token: string): string {
  return `${name}=${token}; HttpOnly; Secure; SameSite=Strict; Path=/`;
}

/** The `Cookie` header with the router's own cookies taken out; null when nothing else is left. */
export function cookiesForTheMac(headers: Headers): string | null {
  const kept = (headers.get('cookie') ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part !== '' && !part.startsWith(OWN_PREFIX));
  return kept.length === 0 ? null : kept.join('; ');
}
