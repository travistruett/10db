import type { MiddlewareHandler } from 'hono';
import { routePath } from 'hono/route';

/** A request slower than this is logged. */
export const SLOW_REQUEST_MS = 250;

/** What one slow request writes to the log. */
export interface SlowRequest {
  /** The route as registered (`/tasks/:id`), never the path asked for, so ids don't scatter the lines. */
  readonly route: string;
  readonly method: string;
  readonly status: number;
  /** From the request's arrival to its response being ready; a stream's body is not waited for. */
  readonly ms: number;
  /** The response body's bytes; null for an event stream or an upgrade, which has no end to count. */
  readonly bytes: number | null;
}

export interface SlowRequestLog {
  /** Milliseconds on a monotonic clock. */
  readonly now: () => number;
  readonly report: (request: SlowRequest) => void;
  readonly thresholdMs?: number;
}

/**
 * The response's size: its declared length, else the bytes of a copy of its body. A stream that never ends
 * (events, an upgrade) is not read, so it has none.
 */
async function responseBytes(response: Response): Promise<number | null> {
  const declared = Number(response.headers.get('content-length') ?? NaN);
  if (Number.isFinite(declared)) return declared;
  const type = response.headers.get('content-type') ?? '';
  if (response.body === null) return 0;
  if (response.status === 101 || type.startsWith('text/event-stream')) return null;
  return (await response.clone().arrayBuffer()).byteLength;
}

/** Reports each request that took longer than the threshold, after its response is built. */
export function slowRequestLog(log: SlowRequestLog): MiddlewareHandler {
  const thresholdMs = log.thresholdMs ?? SLOW_REQUEST_MS;
  return async (c, next) => {
    const startedAt = log.now();
    try {
      await next();
    } finally {
      const ms = log.now() - startedAt;
      if (ms > thresholdMs) {
        log.report({
          route: routePath(c),
          method: c.req.method,
          status: c.res.status,
          ms: Math.round(ms),
          bytes: await responseBytes(c.res),
        });
      }
    }
  };
}
