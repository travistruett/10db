import { createHash, pbkdf2, randomBytes } from 'node:crypto';
import { promisify } from 'node:util';

// A link's secret and password (spec "6. Trust and limits"): neither is stored or logged. The router keeps
// the secret's SHA-256 and the password's PBKDF2 hash and salt, and checks them as `apps/router/src/digests.ts`
// does: the hash of the secret's text, and PBKDF2-SHA-256 of the password's UTF-8 at 100,000 iterations.

const pbkdf2Async = promisify(pbkdf2);

/** The router's count (`PASSWORD_ITERATIONS`): production workerd's cap. */
const PASSWORD_ITERATIONS = 100_000;

export interface LinkSecret {
  /** 32 random bytes, base64url: the URL's fragment, which only the reviewer's browser reads. */
  readonly secret: string;
  /** Lower-case hex SHA-256 of `secret`'s text. */
  readonly hash: string;
}

export function newLinkSecret(): LinkSecret {
  const secret = randomBytes(32).toString('base64url');
  return { secret, hash: createHash('sha256').update(secret).digest('hex') };
}

/** PBKDF2-SHA-256 with a fresh 16-byte salt: the 32-byte hash and the salt, in hex. */
export async function hashLinkPassword(password: string): Promise<{ hash: string; salt: string }> {
  const salt = randomBytes(16);
  const hash = await pbkdf2Async(password, salt, PASSWORD_ITERATIONS, 32, 'sha256');
  return { hash: hash.toString('hex'), salt: salt.toString('hex') };
}
