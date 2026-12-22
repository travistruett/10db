import {
  createServer,
  request as httpRequest,
  type ClientRequest,
  type IncomingMessage,
  type ServerResponse,
  type OutgoingHttpHeaders,
} from 'node:http';
import { connect, type Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import { addressForLog } from './load-failure';
import { proxyAllows, type CameraReach } from './origin-guard';

/**
 * The HTTP proxy Chromium sends every request through, loopback included (`launchOptions`), so the
 * origin guard holds below Playwright: a redirect's next hop, which Playwright's routing never sees,
 * reaches it too. It forwards only what `proxyAllows` lets through for the one app being shot, and
 * answers anything else 403 without forwarding it. It grants nothing new: it reaches only the app,
 * which a process that can reach its own loopback port can reach directly, and, while the app is 10db's
 * own dev UI, reads of the daemon, which answer only to the read-only dev UI token the page is handed.
 */
export interface AppProxy {
  readonly port: number;
  /** What passes until the next call; null lets nothing pass. */
  allow(reach: CameraReach | null): void;
  close(): Promise<void>;
}

export interface AppProxyOptions {
  /** The method and origin. Ordinary page loads can also name the path. */
  readonly onRefused?: (target: string) => void;
  /** Told each tunnel it opened to the app, as `host:port`. */
  readonly onTunnel?: (target: string) => void;
}

/**
 * The header on a 502 the proxy made because the app never answered (refused, reset, or an answer no
 * response can carry), so the camera tells that apart from a 502 of the app's own.
 */
export const NO_ANSWER_HEADER = 'x-10db-pictures-proxy';
export const NO_ANSWER = 'no-answer';

const HOP_BY_HOP = ['proxy-connection', 'proxy-authorization', 'connection', 'keep-alive'];

/** A URL's hostname as a socket takes it: an IPv6 literal without its brackets. */
function socketHost(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
}

function refuse(socket: Duplex): void {
  socket.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
}

/** Starts the proxy on `127.0.0.1` at a port the system picks; it lets nothing pass until `allow`. */
export async function startAppProxy(options: AppProxyOptions = {}): Promise<AppProxy> {
  let allowed: CameraReach | null = null;
  const tunnels = new Set<Duplex>();
  /** Requests forwarded to the app whose answer the browser may still be reading. */
  const forwards = new Set<ClientRequest>();
  const pending = new Set<Duplex>();
  const retire = (): void => {
    allowed = null;
    for (const socket of tunnels) socket.destroy();
    tunnels.clear();
    for (const forward of forwards) forward.destroy();
    forwards.clear();
  };
  const refused = (method: string, target: string, reach = allowed): void => {
    options.onRefused?.(
      `${method} ${addressForLog(target, reach === null || reach.signIn === true || reach.held !== undefined)}`,
    );
  };

  // A proof that finished after this browser context closed cannot authorize a later one.
  const current = async (reach: CameraReach): Promise<boolean> => {
    if (reach !== allowed) return false;
    try {
      if (reach.held === undefined || (await reach.held())) return reach === allowed;
    } catch {
      // An unreadable proof retires only the context that requested it.
    }
    if (reach === allowed) retire();
    return false;
  };

  const forward = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const method = req.method ?? 'GET';
    const target = req.url ?? '';
    const reach = allowed;
    if (
      !proxyAllows(reach, { method, target }) ||
      (reach?.held !== undefined && (!(await current(reach)) || reach !== allowed || res.destroyed))
    ) {
      refused(method, target, reach);
      res.writeHead(403, { 'content-length': '0', connection: 'close' });
      res.end();
      return;
    }
    const url = new URL(target);
    const headers: OutgoingHttpHeaders = Object.fromEntries(
      Object.entries(req.headers).filter(([name]) => !HOP_BY_HOP.includes(name)),
    );
    const upstream = httpRequest(
      {
        host: socketHost(url.hostname),
        port: url.port === '' ? 80 : Number(url.port),
        method,
        path: `${url.pathname}${url.search}`,
        headers,
        agent: false,
      },
      (answer) => {
        const status = answer.statusCode ?? 0;
        // The app's own reason phrase is dropped, and a status a response can't carry is no answer:
        // nothing the app sends may throw here, where an uncaught error would stop the daemon.
        if (status < 200 || status > 599) {
          answer.destroy();
          noAnswer();
          return;
        }
        try {
          res.writeHead(status, answer.headers);
        } catch {
          answer.destroy();
          noAnswer();
          return;
        }
        // An answer cut off ends the browser's too, rather than leaving it waiting for the rest.
        answer.on('error', () => res.destroy());
        answer.on('close', () => {
          if (!answer.complete) res.destroy();
        });
        answer.pipe(res);
      },
    );
    const noAnswer = (): void => {
      if (!res.headersSent) {
        try {
          res.writeHead(502, { 'content-length': '0', [NO_ANSWER_HEADER]: NO_ANSWER });
        } catch {
          // Headers already on their way: ending is all that is left.
        }
      }
      res.end();
    };
    // The browser gone, or the answer done: the request to the app is too, a stream's included.
    forwards.add(upstream);
    res.on('close', () => {
      forwards.delete(upstream);
      upstream.destroy();
    });
    upstream.on('error', noAnswer);
    // The browser asked for no upgrade, so a 101 is no answer it can use.
    upstream.on('upgrade', (_answer, socket) => {
      socket.destroy();
      noAnswer();
    });
    req.pipe(upstream);
  };

  const server = createServer((req, res) => {
    void forward(req, res).catch(() => res.destroy());
  });

  server.on('connect', (req, client: Duplex, head: Buffer) => {
    const target = req.url ?? '';
    const reach = allowed;
    if (reach === null || !proxyAllows(reach, { method: 'CONNECT', target })) {
      refused('CONNECT', target);
      refuse(client);
      return;
    }
    const url = new URL(`http://${target}`);
    // The port as written: a URL drops 80, the default.
    const port = Number(/:(\d+)$/.exec(target)?.[1]);
    pending.add(client);
    client.on('error', () => client.destroy());
    client.on('close', () => {
      pending.delete(client);
    });
    const open = async (): Promise<void> => {
      // Even a TCP connection needs permission. Check again after connecting, before sending bytes.
      if (!(await current(reach)) || reach !== allowed || client.destroyed) {
        refused('CONNECT', target, reach);
        if (!client.destroyed) refuse(client);
        return;
      }
      pending.delete(client);
      const upstream: Socket = connect(port, socketHost(url.hostname));
      tunnels.add(client);
      tunnels.add(upstream);
      const done = (): void => {
        tunnels.delete(client);
        tunnels.delete(upstream);
        client.destroy();
        upstream.destroy();
      };
      upstream.on('error', done);
      upstream.on('close', done);
      client.on('close', done);
      upstream.once('connect', () => {
        void current(reach)
          .then((valid) => {
            if (!valid || reach !== allowed || client.destroyed || upstream.destroyed) {
              done();
              return;
            }
            options.onTunnel?.(target);
            client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
            if (head.length > 0) upstream.write(head);
            upstream.pipe(client);
            client.pipe(upstream);
          })
          .catch(done);
      });
    };
    void open().catch(() => client.destroy());
  });

  // A plain request asking to upgrade (a WebSocket sent without CONNECT) is never forwarded.
  server.on('upgrade', (req, socket: Duplex) => {
    refused(req.method ?? 'GET', req.url ?? '');
    refuse(socket);
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    server.close();
    throw new Error('the pictures proxy has no port');
  }

  return {
    port: address.port,
    allow(reach) {
      retire();
      // A caller may pass the same reach twice. A late approval belongs only to its original context.
      allowed = reach === null ? null : { ...reach };
    },
    close: () =>
      new Promise<void>((resolve) => {
        retire();
        for (const socket of pending) socket.destroy();
        pending.clear();
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}
