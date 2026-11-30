import { z } from 'zod';

/**
 * The two places OpenRouter says what is left to spend, from its own documentation:
 *
 * - `GET /api/v1/credits` answers `{ data: { total_credits, total_usage } }`, the dollars the account bought and
 *   has used, so the balance is their difference. OpenRouter serves it to a management key only; an ordinary key
 *   is refused with a 403.
 *   https://openrouter.ai/docs/api-reference/get-credits
 * - `GET /api/v1/key` answers about the calling key: `{ data: { limit, limit_remaining, usage, ... } }`, where
 *   `limit` and `limit_remaining` are null for a key with no spend limit. Any key may read it.
 *   https://openrouter.ai/docs/api-reference/api-keys/get-current-api-key
 */
const CREDITS_URL = 'https://openrouter.ai/api/v1/credits';
const KEY_URL = 'https://openrouter.ai/api/v1/key';

/** Which of the two endpoints a read asks. */
export const BalanceSource = {
  Credits: 'credits',
  KeyLimit: 'key_limit',
} as const;
export type BalanceSource = (typeof BalanceSource)[keyof typeof BalanceSource];

const CreditsBody = z.object({
  data: z.object({ total_credits: z.number(), total_usage: z.number() }),
});
const KeyBody = z.object({
  data: z.object({
    usage: z.number().nullable().optional(),
    limit: z.number().nullable().optional(),
    limit_remaining: z.number().nullable().optional(),
  }),
});

/** What one balance read came to. No message holds the key. */
export type BalanceRead =
  | { readonly kind: 'balance'; readonly remainingUsd: number }
  /** The key has no spend limit, so the key's own endpoint has no figure to give. */
  | { readonly kind: 'no_limit' }
  /** The endpoint is closed to this key (a 403): the credits endpoint wants a management key. */
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'failed'; readonly message: string };

/** What the calling key says of itself: its spend to date and any limit set on it. No message holds the key. */
export type KeyRead =
  | {
      readonly kind: 'key';
      /** Dollars the key has spent, all time; null when OpenRouter sent none. */
      readonly usageUsd: number | null;
      readonly limitUsd: number | null;
      readonly limitRemainingUsd: number | null;
    }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'failed'; readonly message: string };

interface Ask {
  readonly key: string;
  readonly fetch: typeof fetch;
  readonly signal: AbortSignal;
}

type BodyRead =
  | { readonly kind: 'body'; readonly value: unknown }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'failed'; readonly message: string };

/** One GET with the account's key. Never throws. */
async function getBody(url: string, q: Ask): Promise<BodyRead> {
  try {
    const response = await q.fetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${q.key}` },
      signal: q.signal,
    });
    if (response.status === 403) return { kind: 'forbidden' };
    if (response.status === 401)
      return { kind: 'failed', message: 'OpenRouter rejected the key on this account' };
    if (!response.ok)
      return { kind: 'failed', message: `OpenRouter answered HTTP ${String(response.status)}` };
    const value: unknown = await response.json();
    return { kind: 'body', value };
  } catch (error) {
    return {
      kind: 'failed',
      message: `OpenRouter could not be reached (${error instanceof Error ? error.name : 'error'})`,
    };
  }
}

/** One read of `GET /api/v1/key` with the account's key. Never throws. */
export async function readOpenRouterKey(q: Ask): Promise<KeyRead> {
  const read = await getBody(KEY_URL, q);
  if (read.kind !== 'body') return read;
  const parsed = KeyBody.safeParse(read.value);
  if (!parsed.success) return { kind: 'failed', message: 'OpenRouter sent no usable key figures' };
  const { usage, limit, limit_remaining: remaining } = parsed.data.data;
  return {
    kind: 'key',
    usageUsd: usage ?? null,
    limitUsd: limit ?? null,
    limitRemainingUsd: remaining ?? null,
  };
}

/** One request to the endpoint `source` names, with the account's key. Never throws. */
export async function readOpenRouterBalance(
  q: Ask & { readonly source: BalanceSource },
): Promise<BalanceRead> {
  if (q.source === BalanceSource.KeyLimit) {
    const read = await readOpenRouterKey(q);
    if (read.kind !== 'key') return read;
    return read.limitRemainingUsd === null
      ? { kind: 'no_limit' }
      : { kind: 'balance', remainingUsd: read.limitRemainingUsd };
  }
  const read = await getBody(CREDITS_URL, q);
  if (read.kind !== 'body') return read;
  const parsed = CreditsBody.safeParse(read.value);
  if (!parsed.success)
    return { kind: 'failed', message: 'OpenRouter sent no usable credit balance' };
  return {
    kind: 'balance',
    remainingUsd: parsed.data.data.total_credits - parsed.data.data.total_usage,
  };
}
