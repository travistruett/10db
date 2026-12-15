import type { AddressInfo } from 'node:net';
import { serve } from '@hono/node-server';
import type { SocketRegistry } from '../devices';
import { IDLE_SOCKETS_STAY_OPEN, Listener } from '../listeners';

export interface PreviewListener {
  readonly port: number;
  close(): Promise<void>;
}

export type PreviewListenResult =
  | { readonly ok: true; readonly listener: PreviewListener }
  | { readonly ok: false; readonly holder: string | null };

/**
 * An HTTP server on 127.0.0.1 answering with the preview app, which Tailscale serve fronts on the preview port.
 * Closing it ends every preview session, so a stopped share leaves no cookie that is still good.
 */
export async function startPreviewListener(input: {
  readonly fetch: (req: Request) => Response | Promise<Response>;
  readonly port: number;
  readonly sockets: SocketRegistry;
  readonly holderOf: (port: number) => Promise<string | null>;
}): Promise<PreviewListenResult> {
  const server = serve({
    fetch: (req) => input.fetch(req),
    hostname: '127.0.0.1',
    port: input.port,
    serverOptions: IDLE_SOCKETS_STAY_OPEN,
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
