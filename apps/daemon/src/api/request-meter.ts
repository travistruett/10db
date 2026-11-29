import type { MiddlewareHandler } from 'hono';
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
 * Times each request's synchronous part: from its arrival until its handlers first yield, which is when
 * a handler that awaits (a long poll, a body, a git call) hands the thread back. What a request spends
 * waiting is not the daemon's work, and the work after an await is a unit of its own where it has one.
 * Hono runs the chain's synchronous start inside `next()`, so a `next()` that has returned its promise
 * has used up that part.
 */
export function requestMeter(meter: RequestMeter): MiddlewareHandler {
  return (c, next) =>
    meter.measure(
      // The route as registered (`/tasks/:id`), never the path asked for, so ids don't scatter the lines;
      // the query's names, never its values, which may be tickets; and who asked.
      () => {
        const query = Object.keys(c.req.query());
        return `${c.req.method} ${routePath(c)}${query.length === 0 ? '' : `?${query.join('&')}`} from ${callerOf(c.req)}`;
      },
      () => next(),
    );
}
