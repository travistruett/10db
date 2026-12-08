import type { ReviewLabel } from '@10db/contracts';
import { readCookie, sessionCookie } from './cookies';
import type { Install } from './install';
import { readSessionToken, type SessionClaims } from './session-token';

// The session behind a request's cookie: its token's HMAC and expiry are checked here with no storage
// read. Only an expired token goes to the object, which refreshes it for the live generation when the
// session still stands, and the cookie is set again.

export type CookieSession =
  | { kind: 'ok'; claims: SessionClaims; setCookie: string | null }
  | { kind: 'none' };

export async function cookieSession(input: {
  headers: Headers;
  cookie: string;
  sessionKey: string;
  label: ReviewLabel;
  install: DurableObjectStub<Install>;
}): Promise<CookieSession> {
  const token = readCookie(input.headers, input.cookie);
  if (token === null) return { kind: 'none' };
  const read = await readSessionToken(input.sessionKey, token, Math.floor(Date.now() / 1000));
  if (read?.claims.label !== input.label) return { kind: 'none' };
  if (!read.expired) return { kind: 'ok', claims: read.claims, setCookie: null };
  const fresh = await input.install.refresh(read.claims);
  if (fresh === null) return { kind: 'none' };
  return { kind: 'ok', claims: fresh.claims, setCookie: sessionCookie(input.cookie, fresh.token) };
}
