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
  data: z.object({ limit_remaining: z.number().nullable().optional() }),
});

/** What one balance read came to. No message holds the key. */
export type BalanceRead =
  | { readonly kind: 'balance'; readonly remainingUsd: number }
  /** The key has no spend limit, so the key's own endpoint has no figure to give. */
  | { readonly kind: 'no_limit' }
  /** The endpoint is closed to this key (a 403): the credits endpoint wants a management key. */
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'failed'; readonly message: string };

/** One request to the endpoint `source` names, with the account's key. Never throws. */
export async function readOpenRouterBalance(q: {
  readonly source: BalanceSource;
  readonly key: string;
  readonly fetch: typeof fetch;
  readonly signal: AbortSignal;
}): Promise<BalanceRead> {
  try {
    const response = await q.fetch(q.source === BalanceSource.Credits ? CREDITS_URL : KEY_URL, {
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
    if (q.source === BalanceSource.Credits) {
      const parsed = CreditsBody.safeParse(value);
      if (!parsed.success)
        return { kind: 'failed', message: 'OpenRouter sent no usable credit balance' };
      return {
        kind: 'balance',
        remainingUsd: parsed.data.data.total_credits - parsed.data.data.total_usage,
      };
    }
    const parsed = KeyBody.safeParse(value);
    if (!parsed.success) return { kind: 'failed', message: 'OpenRouter sent no usable key limit' };
    const remaining = parsed.data.data.limit_remaining;
    return remaining === null || remaining === undefined
      ? { kind: 'no_limit' }
      : { kind: 'balance', remainingUsd: remaining };
  } catch (error) {
    return {
      kind: 'failed',
      message: `OpenRouter could not be reached (${error instanceof Error ? error.name : 'error'})`,
    };
  }
}
