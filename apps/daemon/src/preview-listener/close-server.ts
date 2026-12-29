import type { Server as HttpServer } from 'node:http';
import type { Socket } from 'node:net';

/**
 * A close that always ends. `server.close` waits for every connection, and `closeAllConnections` leaves out the ones an
 * upgrade took over, a refused or half-made upgrade included, so one client that holds on would keep it waiting for
 * good. Called before the server listens, so no connection is missed.
 */
export function closesWithItsConnections(
  server: Pick<HttpServer, 'on' | 'close'>,
): () => Promise<void> {
  const open = new Set<Socket>();
  server.on('connection', (socket: Socket) => {
    open.add(socket);
    socket.once('close', () => {
      open.delete(socket);
    });
  });
  return () =>
    new Promise((resolve) => {
      server.close(() => {
        resolve();
      });
      for (const socket of open) socket.destroy();
    });
}
