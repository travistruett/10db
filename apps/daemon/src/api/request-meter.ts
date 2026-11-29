import type { MiddlewareHandler } from 'hono';
import { routePath } from 'hono/route';

/** Times a unit of the daemon's own work; the composition root hands the API the daemon's meter. */
export interface RequestMeter {
  /** `unit` names the work and is read only when the work turns out slow. */
  readonly measure: <T>(unit: () => string, run: () => T) => T;
}

/**
 * Times each request's synchronous part: from its arrival until its handlers first yield, which is when
 * a handler that awaits (a long poll, a body, a git call) hands the thread back. What a request spends
 * waiting is not the daemon's work, and the work after an await is a unit of its own where it has one.
 * Hono runs the chain's synchronous start inside `next()`, so a `next()` that has returned its promise
 * has used up that part.
 */
export function requestMeter(meter: RequestMeter): MiddlewareHandler {
  return (c, next) =>
    meter.measure(
      // The route as registered (`/tasks/:id`), never the path asked for, so ids don't scatter the lines.
      () => `${c.req.method} ${routePath(c)}`,
      () => next(),
    );
}
