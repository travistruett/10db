import { DomainError } from '@10db/contracts';
import { z } from 'zod';
import { readCapped } from './capped-answer';

/** One call's limit, its answer included. */
const CALL_LIMIT_MS = 10_000;
/** The longest answer read: a page of 50 zones is well under this. */
const ANSWER_MAX = 512 * 1024;

/** A call to Cloudflare that failed. Its words name the call and a code, never what was sent or answered. */
export class CloudflareCallError extends DomainError {
  override readonly name = 'CloudflareCallError';
  /** Cloudflare's HTTP status; null when it gave no answer. */
  readonly status: number | null;
  constructor(status: number | null, message: string) {
    super('upstream', message);
    this.status = status;
  }
}

/** The code in a refusal: the API's number, or the sign-in's word. */
const Refusal = z.union([
  z
    .object({ errors: z.array(z.object({ code: z.number() })).min(1) })
    .transform((body) => body.errors.map((e) => String(e.code)).join(', ')),
  z.object({ error: z.string().regex(/^[a-z_]{1,40}$/) }).transform((body) => body.error),
]);

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * One call to Cloudflare, its answer parsed with `schema`. `what` completes "Cloudflare refused to …". No redirect is
 * followed, so a credential goes only to the address given here.
 */
export async function callCloudflare<T>(
  fetchFn: typeof fetch,
  what: string,
  schema: z.ZodType<T>,
  url: URL,
  init: Pick<RequestInit, 'method' | 'headers' | 'body'>,
  signal?: AbortSignal,
): Promise<T> {
  const limit = AbortSignal.timeout(CALL_LIMIT_MS);
  let response: Response;
  let text: string | null;
  try {
    response = await fetchFn(url, {
      ...init,
      redirect: 'error',
      cache: 'no-store',
      signal: signal === undefined ? limit : AbortSignal.any([limit, signal]),
    });
    text = await readCapped(response, ANSWER_MAX);
  } catch {
    // The caller's own stop, not Cloudflare's silence. A fetch's own words can quote a header, so none are kept.
    signal?.throwIfAborted();
    throw new CloudflareCallError(
      null,
      `Cloudflare didn't answer when 10db tried to ${what}. Check your connection and try again.`,
    );
  }
  const body = text === null ? undefined : parseJson(text);
  if (!response.ok) {
    const code = Refusal.safeParse(body);
    throw new CloudflareCallError(
      response.status,
      `Cloudflare refused to ${what} (HTTP ${String(response.status)}${code.success ? `, ${code.data}` : ''}).`,
    );
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success)
    throw new CloudflareCallError(
      response.status,
      `10db couldn't read Cloudflare's answer when it tried to ${what}. Update 10db and try again.`,
    );
  return parsed.data;
}
