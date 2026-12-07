import type { AddressInfo } from 'node:net';
import { serve, type WebSocketServerLike } from '@hono/node-server';
import { WebSocketServer } from 'ws';
import { IDLE_SOCKETS_STAY_OPEN, Listener, type ApiBindings } from '../listeners';
import type { SocketRegistry } from '../devices';

export interface ShareListener {
  readonly port: number;
  close(): Promise<void>;
}

export type ShareListenResult =
  | { readonly ok: true; readonly listener: ShareListener }
  | { readonly ok: false; readonly holder: string | null };

/**
 * A second HTTP server on 127.0.0.1 with its own WebSocket server, answering with the same app as the main
 * listener but marked as the share listener, which Tailscale serve fronts.
 */
export async function startShareListener(input: {
  readonly fetch: (req: Request, env: ApiBindings) => Response | Promise<Response>;
  readonly port: number;
  readonly sockets: SocketRegistry;
  /** Watches the listener's sockets for as long as its WebSocket server is open. */
  readonly keepAlive: (wss: WebSocketServer) => void;
  readonly holderOf: (port: number) => Promise<string | null>;
}): Promise<ShareListenResult> {
  const wss = new WebSocketServer({ noServer: true });
  input.keepAlive(wss);
  const server = serve({
    // The env is marked in place: the server reads back what the upgrade helper writes on this very object.
    fetch: (req, env) => input.fetch(req, Object.assign(env, { listener: Listener.Share })),
    hostname: '127.0.0.1',
    port: input.port,
    serverOptions: IDLE_SOCKETS_STAY_OPEN,
    // ws declares `options.noServer?: boolean`, which WebSocketServerLike rejects under
    // exactOptionalPropertyTypes; the runtime shape is what @hono/node-server expects.
    websocket: { server: wss as WebSocketServerLike },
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
    wss.close();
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
        input.sockets.closeListener(Listener.Share);
        for (const client of wss.clients) client.terminate();
        wss.close();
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
