import { createServer } from 'node:net';

/** No loopback port could be bound. */
export class NoFreePortError extends Error {
  override readonly name = 'NoFreePortError';
}

/** A loopback port nothing listens on: `preferred` when it is free. */
export function freePort(preferred: number | null): Promise<number> {
  const tryPort = (port: number): Promise<number | null> =>
    new Promise((resolve) => {
      const server = createServer();
      server.once('error', () => {
        resolve(null);
      });
      server.listen(port, '127.0.0.1', () => {
        const address = server.address();
        const taken = typeof address === 'object' && address !== null ? address.port : null;
        server.close(() => {
          resolve(taken);
        });
      });
    });
  return (async () => {
    if (preferred !== null) {
      const again = await tryPort(preferred);
      if (again !== null) return again;
    }
    const port = await tryPort(0);
    if (port === null) throw new NoFreePortError('No loopback port is free');
    return port;
  })();
}
