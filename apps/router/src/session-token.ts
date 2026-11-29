import { ReviewLabel, ReviewSessionId } from '@10db/contracts';
import { hmacSha256, sameSecret } from './digests';
import { base64url } from './encoding';

// The reviewer's session token, `v1.<label>.<epoch>.<session>.<generation>.<expiry>.<hmac>` under
// `SESSION_KEY`. The app's proxy checks it with no storage read; only an expired one goes to the object to
// be refreshed. The object, not the token, says whether the session still stands.

export const SESSION_TOKEN_SECONDS = 15 * 60;

export interface SessionClaims {
  label: ReviewLabel;
  epoch: number;
  session: ReviewSessionId;
  generation: number;
  /** Unix seconds. */
  expiresAt: number;
}

const PATTERN =
  /^v1\.([a-z2-7]{26})\.(\d{1,10})\.([a-z2-7]{16})\.(\d{1,10})\.(\d{1,12})\.([A-Za-z0-9_-]{43})$/;

function body(claims: SessionClaims): string {
  return [
    'v1',
    claims.label,
    String(claims.epoch),
    claims.session,
    String(claims.generation),
    String(claims.expiresAt),
  ].join('.');
}

export async function mintSessionToken(key: string, claims: SessionClaims): Promise<string> {
  const text = body(claims);
  return `${text}.${base64url(await hmacSha256(key, text))}`;
}

/** The claims of a token whose HMAC is right, and whether it has expired; null for anything else. */
export async function readSessionToken(
  key: string,
  token: string,
  nowSeconds: number,
): Promise<{ claims: SessionClaims; expired: boolean } | null> {
  const match = PATTERN.exec(token);
  if (match === null) return null;
  const [, label, epoch, session, generation, expiresAt, mac] = match;
  const parsedLabel = ReviewLabel.safeParse(label);
  const parsedSession = ReviewSessionId.safeParse(session);
  if (!parsedLabel.success || !parsedSession.success || mac === undefined) return null;
  const claims: SessionClaims = {
    label: parsedLabel.data,
    epoch: Number(epoch),
    session: parsedSession.data,
    generation: Number(generation),
    expiresAt: Number(expiresAt),
  };
  const expected = base64url(await hmacSha256(key, body(claims)));
  if (!(await sameSecret(mac, expected))) return null;
  return { claims, expired: claims.expiresAt <= nowSeconds };
}
