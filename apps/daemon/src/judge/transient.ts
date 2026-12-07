/**
 * A call that failed in a way that clears on its own: HTTP 408, 429 or 5xx, or a connection that dropped before
 * an answer. The judge may try it again; any other failure would fail the same way. The message names no key.
 */
export class JudgeTransientError extends Error {
  override readonly name = 'JudgeTransientError';
  /** How long the provider asked to be left alone (its Retry-After); null when it said nothing usable. */
  readonly retryAfterMs: number | null;
  constructor(message: string, retryAfterMs: number | null) {
    super(message);
    this.retryAfterMs = retryAfterMs;
  }
}

/** Whether an HTTP status says the provider may answer if asked again: a timeout, a rate limit or a server error. */
export function isTransientStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

/**
 * A Retry-After header in milliseconds from `now`: delay seconds or an HTTP date, never negative; null when absent
 * or unreadable.
 */
function retryAfterMs(header: string | null, now: number): number | null {
  if (header === null) return null;
  const text = header.trim();
  if (/^\d+$/.test(text)) return Number(text) * 1000;
  const at = Date.parse(text);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}

/** The transient error of a failed HTTP answer, with its Retry-After; null when asking again would fail the same way. */
export function transientOf(response: Response, message: string): JudgeTransientError | null {
  return isTransientStatus(response.status)
    ? new JudgeTransientError(
        message,
        retryAfterMs(response.headers.get('retry-after'), Date.now()),
      )
    : null;
}

/**
 * Sends a request, turning a connection that dropped before an answer into a transient error. A stop by `signal`
 * is never one: it is thrown as it came.
 */
export async function reach(
  provider: string,
  signal: AbortSignal,
  request: () => Promise<Response>,
): Promise<Response> {
  try {
    return await request();
  } catch (error) {
    if (signal.aborted || !(error instanceof TypeError)) throw error;
    throw new JudgeTransientError(`${provider} could not be reached: ${error.message}`, null);
  }
}
