import type { AddressInfo } from 'node:net';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { serve } from '@hono/node-server';
import type { Clock, Timer } from '../clock';
import type { SocketRegistry } from '../devices';
import { IDLE_SOCKETS_STAY_OPEN, Listener } from '../listeners';
import { proxyUpgrade } from '../preview-proxy';
import type { ShareListenResult } from '../sharing';
import { admit } from './admit';
import { createPreviewApp, type PreviewAppDeps } from './app';
import { ownerOf } from './sessions';

/** An open socket is a page being looked at: this often it renews its session and its project's app. */
const SOCKET_BEAT_MS = 60_000;

/** The path of an upgrade as the app's router would read it; null when the target is not a path. */
function pathOf(target: string | undefined): string | null {
  if (target === undefined || !target.startsWith('/')) return null;
  try {
    return decodeURI(new URL(`http://preview${target}`).pathname);
  } catch {
    return null;
  }
}

/**
 * An HTTP server on 127.0.0.1 answering with the preview app, which Tailscale serve fronts on the pages port.
 * Closing it ends every preview session, so a stopped share leaves no cookie that is still good.
 */
export async function startPreviewListener(
  input: PreviewAppDeps & {
    readonly port: number;
    readonly clock: Clock;
    readonly sockets: SocketRegistry;
    readonly holderOf: (port: number) => Promise<string | null>;
  },
): Promise<ShareListenResult> {
  const app = createPreviewApp(input);
  const server = serve({
    fetch: app.fetch,
    hostname: '127.0.0.1',
    port: input.port,
    serverOptions: IDLE_SOCKETS_STAY_OPEN,
  });
  server.on('upgrade', (req: IncomingMessage, client: Duplex, head: Buffer) => {
    client.on('error', () => {
      client.destroy();
    });
    const refuse = (line: string): void => {
      client.end(`HTTP/1.1 ${line}\r\nconnection: close\r\ncontent-length: 0\r\n\r\n`);
    };
    const path = pathOf(req.url);
    if (path === null) {
      refuse('400 Bad Request');
      return;
    }
    const admitted = admit(input, {
      method: req.method ?? 'GET',
      path,
      header: (name) => {
        const value = req.headers[name];
        return Array.isArray(value) ? value.join(', ') : value;
      },
    });
    const session = admitted.ok ? admitted.session : null;
    const appUrl = session === null ? null : input.appUrlOf(session.projectId);
    if (session === null || appUrl === null) {
      refuse(admitted.ok ? '404 Not Found' : `${String(admitted.status)} ${admitted.error}`);
      return;
    }
    let beat: Timer | null = null;
    const look = (): void => {
      if (input.sessions.find(session.sessionId) === null) return;
      input.keepUp(session);
      beat = input.clock.setTimeout(look, SOCKET_BEAT_MS);
    };
    look();
    client.once('close', () => {
      beat?.cancel();
    });
    proxyUpgrade(req, client, head, {
      appUrl,
      owner: ownerOf(session),
      sockets: input.sessions.socketsOf(session),
    });
  });
  const failure = await new Promise<NodeJS.ErrnoException | null>((resolve) => {
    server.once('listening', () => {
      resolve(null);
    });
    server.once('error', (error: NodeJS.ErrnoException) => {
      resolve(error);
    });
  });
  if (failure !== null) {
    if (failure.code === 'EADDRINUSE') {
      return { ok: false, holder: await input.holderOf(input.port) };
    }
    throw failure;
  }
  // A server listening on a TCP port reports an AddressInfo.
  const port = (server.address() as AddressInfo).port;
  return {
    ok: true,
    listener: {
      port,
      async close() {
        input.sockets.closeListener(Listener.Preview);
        if ('closeAllConnections' in server) server.closeAllConnections();
        await new Promise<void>((resolve) => {
          server.close(() => {
            resolve();
          });
        });
      },
    },
  };
}
