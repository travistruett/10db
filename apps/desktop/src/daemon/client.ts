import { ANSWERER_HEADER, Answerer, SCREEN_READ_HEADER, refusalText } from '@10db/contracts';
import type { AppType } from '@10db/daemon';
import { hc } from 'hono/client';
import { z } from 'zod';
import type { DaemonConnection } from './connection';

/**
 * A fetch that sends only reads. A screen drawn for a session is read-only twice over: the daemon holds
 * its token to GET routes, and this refuses anything else before it leaves the window.
 */
const readOnlyFetch: typeof fetch = (input, init) => {
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
  return method === 'GET'
    ? fetch(input, init)
    : Promise.reject(new Error(`A screen is drawn read-only: ${method} was not sent`));
};

/**
 * What every typed client of one connection sends: its token, who it is answering for (the app is the
 * builder's own; any other API caller is recorded as an agent), and only reads for a screen's frame. A
 * frame that holds its window's own token also says so, and the daemon holds its requests to a screen's.
 */
function clientOptions(conn: DaemonConnection) {
  return {
    headers: {
      Authorization: `Bearer ${conn.token}`,
      [ANSWERER_HEADER]: Answerer.Builder,
      ...(conn.screenRead === true ? { [SCREEN_READ_HEADER]: '1' } : {}),
    },
    ...(conn.readOnly === true ? { fetch: readOnlyFetch } : {}),
    ...(conn.fetch !== undefined ? { fetch: conn.fetch } : {}),
  };
}

/** The typed client for a daemon route that takes no credential (pairing a device). */
export function createAnonymousDaemonClient(url: string) {
  return hc<AppType>(url);
}

/** The typed Hono client for one daemon connection; every call carries the token it was given. */
export function createDaemonClient(conn: DaemonConnection) {
  return hc<AppType>(conn.url, clientOptions(conn));
}

export type DaemonClient = ReturnType<typeof createDaemonClient>;

/** A non-2xx answer from the daemon; `message` is the daemon's own explanation. */
export class DaemonRequestError extends Error {
  override readonly name = 'DaemonRequestError';
  // Declared fields, not parameter properties: erasableSyntaxOnly rejects those (TS1294).
  readonly status: number;
  readonly body: unknown;
  constructor(status: number, body: unknown, message: string) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

/** The daemon's own explanation of a failed call, or that it couldn't be reached. */
export const daemonMessage = (error: unknown): string =>
  error instanceof DaemonRequestError ? error.message : "Couldn't reach the daemon.";

const ErrorBody = z.object({
  error: z.string().optional(),
  message: z.string().optional(),
  issues: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
});

function errorMessage(status: number, body: unknown): string {
  const parsed = ErrorBody.safeParse(body);
  if (!parsed.success) return `The daemon answered HTTP ${String(status)}`;
  const { message, issues, error } = parsed.data;
  if (message) return message;
  if (issues && issues.length > 0) return refusalText(issues);
  return error ?? `The daemon answered HTTP ${String(status)}`;
}

/** Throws the typed error for a non-2xx answer whose body was already read. */
export function refuse(status: number, body: unknown): never {
  throw new DaemonRequestError(status, body, errorMessage(status, body));
}

/** Parses a daemon response with its contract schema; throws `DaemonRequestError` on non-2xx. */
export async function readJson<S extends z.ZodType>(
  res: Pick<Response, 'ok' | 'status' | 'json'>,
  schema: S,
): Promise<z.output<S>> {
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) refuse(res.status, body);
  return schema.parse(body);
}
