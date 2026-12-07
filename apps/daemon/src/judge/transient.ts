import { z } from 'zod';
import { isOutboundTransportError } from '../outbound';

/**
 * A call that failed in a way that clears on its own: HTTP 408, 429, 500, 502, 503 or 504, or a connection that
 * dropped before an answer was read. The judge may try it again; any other failure would fail the same way. The
 * message names no key.
 */
export class JudgeTransientError extends Error {
  override readonly name = 'JudgeTransientError';
  /** The provider's Retry-After header as it came; null when it sent none. */
  readonly retryAfter: string | null;
  constructor(message: string, retryAfter: string | null) {
    super(message);
    this.retryAfter = retryAfter;
  }
}

const TRANSIENT_STATUSES = [408, 429, 500, 502, 503, 504] as const;

/** Whether an HTTP status says the provider may answer if asked again: a timeout, a rate limit or a server error. */
export function isTransientStatus(status: number): boolean {
  return TRANSIENT_STATUSES.some((transient) => transient === status);
}

/**
 * A Retry-After header in milliseconds from `now`: delay seconds or an HTTP date, never negative; null when absent
 * or unreadable.
 */
export function retryAfterMs(header: string | null, now: number): number | null {
  if (header === null) return null;
  const text = header.trim();
  if (/^\d+$/.test(text)) return Number(text) * 1000;
  const at = Date.parse(text);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}

/** The transient error of a failed HTTP answer, with its Retry-After; null when asking again would fail the same way. */
export function transientOf(response: Response, message: string): JudgeTransientError | null {
  return isTransientStatus(response.status)
    ? new JudgeTransientError(message, response.headers.get('retry-after'))
    : null;
}

const CodedCause = z.object({ cause: z.object({ code: z.string() }) });

/**
 * Whether what `fetch` or a body read threw is a connection that dropped. Both throw a TypeError, as they do for a
 * request that can't be sent at all (a bad header or URL), so the cause's code decides, or without one the message.
 */
function isDroppedConnection(error: unknown): error is TypeError {
  if (!(error instanceof TypeError)) return false;
  return CodedCause.safeParse(error).success
    ? isOutboundTransportError(error)
    : error.message === 'fetch failed' || error.message === 'terminated';
}

/**
 * Sends a request and reads its answer, turning a connection that dropped on the way into a transient error. A stop
 * by `signal` is never one: it is thrown as it came.
 */
export async function reach<T>(
  provider: string,
  signal: AbortSignal,
  exchange: () => Promise<T>,
): Promise<T> {
  try {
    return await exchange();
  } catch (error) {
    if (signal.aborted || !isDroppedConnection(error)) throw error;
    throw new JudgeTransientError(`${provider} could not be reached: ${error.message}`, null);
  }
}
