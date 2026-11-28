import type { MiddlewareHandler } from 'hono';
import { routePath } from 'hono/route';

/** A request slower than this is logged. */
const SLOW_REQUEST_MS = 250;

/** What one slow request writes to the log. */
export interface SlowRequest {
  /** The route as registered (`/tasks/:id`), never the path asked for, so ids don't scatter the lines. */
  readonly route: string;
  readonly method: string;
  readonly status: number;
  /** From the request's arrival to its response being ready; a stream's body is not waited for. */
  readonly ms: number;
  /** The response's declared length; null when it declares none (a JSON body, a stream), which isn't counted. */
  readonly bytes: number | null;
}

export interface SlowRequestLog {
  /** Milliseconds on a monotonic clock. */
  readonly now: () => number;
  readonly report: (request: SlowRequest) => void;
}

/**
 * The response's declared length, or null. The body is never read or copied: that would hold the slowest
 * responses longer, buffer a second copy of them and wait on a stream's end.
 */
function declaredBytes(response: Response): number | null {
  const declared = Number(response.headers.get('content-length') ?? NaN);
  return Number.isFinite(declared) ? declared : null;
}

/** Reports each request that took longer than the threshold, after its response is built. */
export function slowRequestLog(log: SlowRequestLog): MiddlewareHandler {
  return async (c, next) => {
    const startedAt = log.now();
    try {
      await next();
    } finally {
      const ms = log.now() - startedAt;
      if (ms > SLOW_REQUEST_MS) {
        log.report({
          route: routePath(c),
          method: c.req.method,
          status: c.res.status,
          ms: Math.round(ms),
          bytes: declaredBytes(c.res),
        });
      }
    }
  };
}
