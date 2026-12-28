import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  FactoryConnectionError,
  readFactoryConnection,
  VITE_ORIGIN,
} from './factory-connection.ts';
import { FACTORY_CONNECTION_PATH } from './factory-vite.ts';

type ConnectionRoute = (req: IncomingMessage, res: ServerResponse, next: () => void) => void;

/**
 * `GET /__tendb/factory-connection`, answered by `answer` to a browser's same-origin fetch to `host` only: the
 * Host check stops a page that rebinds its own name to 127.0.0.1 (this runs before Vite's own host check), and
 * `Sec-Fetch-Site` another origin's page, since the answer holds a token.
 */
export function connectionRoute(
  host: string,
  answer: () => { status: number; body: unknown },
): ConnectionRoute {
  return (req, res, next) => {
    if (req.url?.split('?')[0] !== FACTORY_CONNECTION_PATH) {
      next();
      return;
    }
    const reply = (status: number, body: unknown): void => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify(body));
    };
    if (
      req.method !== 'GET' ||
      req.headers.host !== host ||
      req.headers['sec-fetch-site'] !== 'same-origin'
    ) {
      reply(403, { error: 'forbidden' });
      return;
    }
    const { status, body } = answer();
    reply(status, body);
  };
}

/**
 * The dev server's answer to `GET /__tendb/factory-connection`: the factory daemon's address and token, read from
 * `dataDir` on every request, so a restarted 10db (a new token, maybe a new port) is followed without restarting
 * Vite. A 503 means 10db is between runs, and the page asks again.
 */
export function factoryConnectionRoute(
  dataDir: string,
  origin: string = VITE_ORIGIN,
): ConnectionRoute {
  return connectionRoute(new URL(origin).host, () => {
    try {
      return { status: 200, body: readFactoryConnection(dataDir) };
    } catch (error) {
      if (!(error instanceof FactoryConnectionError)) throw error;
      return { status: 503, body: { error: error.message } };
    }
  });
}
