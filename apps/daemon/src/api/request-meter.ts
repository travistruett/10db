import type { Context, Env, Hono } from 'hono';
import { routePath } from 'hono/route';

/** Times a unit of the daemon's own work; the composition root hands the API the daemon's meter. */
export interface RequestMeter {
  /** `unit` names the work and is read only when the work turns out slow. */
  readonly measure: <T>(unit: () => string, run: () => T) => T;
}

/** The skill's header: its calls come from an agent, not the app. */
const SKILL_VERSION_HEADER = 'x-10db-skill-version';

/**
 * Who asked: the skill, the page's origin (the desktop window, the phone's served app) or the client's
 * user agent (curl, node). Enough to tell the app's reads from an agent's or a script's.
 */
function callerOf(request: { header: (name: string) => string | undefined }): string {
  if (request.header(SKILL_VERSION_HEADER) !== undefined) return 'agent-skill';
  return request.header('origin') ?? request.header('user-agent')?.split(' ')[0] ?? 'unknown';
}

/**
 * Times a request's handlers, not the chain's start. Hono's `cors` and `validator` await before they call
 * `next()`, so a meter that only wraps `next()` ends before any guard or handler runs; instead each
 * middleware and handler is timed for the synchronous run it gets each time Hono calls it, which includes
 * the rest of the chain it calls inside it. Work a handler does after its own await (a body read, a git call)
 * is not timed, and a wait (a long poll) is never inside a timed run, so it costs nothing.
 *
 * Install it on a fresh app, before any route or middleware is added.
 */
export function meterRequests<E extends Env>(app: Hono<E>, meter: RequestMeter): void {
  // Timed runs nest (a middleware calls `next()` inside its own run); the outermost carries the unit.
  let timing = false;
  const timed = <T>(c: Context, run: () => T): T => {
    if (timing) return run();
    timing = true;
    try {
      return meter.measure(
        // The route as registered (`/tasks/:id`), never the path asked for, so ids don't scatter the lines;
        // the query's names, never its values, which may be tickets; and who asked.
        () => {
          const query = Object.keys(c.req.query());
          return `${c.req.method} ${routePath(c)}${query.length === 0 ? '' : `?${query.join('&')}`} from ${callerOf(c.req)}`;
        },
        run,
      );
    } finally {
      timing = false;
    }
  };

  const { router } = app;
  const add = router.add.bind(router);
  router.add = (method, path, entry) => {
    // Hono keeps the handler beside its route record; only the callable is replaced.
    const [handler, route] = entry;
    // The router types its handlers loosely (`any`); what they return is passed through as it came.
    const wrapped: typeof handler = (c, next) =>
      timed(c, (): unknown => {
        const result: unknown = handler(c, next);
        return result;
      });
    add(method, path, [wrapped, route]);
  };
}
