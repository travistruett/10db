import { createServer, request, type IncomingMessage } from 'node:http';
import { once } from 'node:events';
import { expect, it } from 'vitest';
import { silentLogger } from '../log';
import { startLaneProxy } from './lane-proxy';

// Value: protects=a cancelled browser cannot open a late tunnel or leave an authenticated stream;
// fails_when=ownership resolves after close and connects, or loss leaves a stream open;
// why_new=core browser permissions; no_claim=foreign port ownership.
it('retires an active stream and a CONNECT waiting for the lane to prove ownership', async () => {
  let connections = 0;
  const started = Promise.withResolvers<true>();
  const finish = Promise.withResolvers<true>();
  const app = createServer((_req, res) => {
    res.write('stream');
  });
  app.on('connection', () => {
    connections += 1;
  });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  const addr = app.address();
  if (addr === null || typeof addr === 'string') throw new Error('no port');
  const authority = `127.0.0.1:${String(addr.port)}`;
  const proxy = await startLaneProxy(
    {
      async check(_port, from) {
        if (from?.tunnel === true) {
          started.resolve(true);
          await finish.promise;
        }
        return { kind: 'owned', connectTo: '127.0.0.1' };
      },
    },
    silentLogger,
  );
  const to = { host: '127.0.0.1', port: proxy.port, agent: false } as const;
  const stream = request({ ...to, path: `http://${authority}/events` });
  const pending = request({ ...to, method: 'CONNECT', path: authority });
  pending.on('error', () => undefined);
  pending.on('connect', (_res, socket) => socket.destroy());
  try {
    const answer = new Promise<IncomingMessage>((resolve, reject) => {
      stream.on('response', resolve);
      stream.on('error', reject);
    });
    stream.end();
    const res = await answer;
    res.on('error', () => undefined);
    const closed = new Promise<void>((resolve) => res.once('close', resolve));
    res.resume();
    pending.end();
    await started.promise;
    proxy.revoke();
    await closed;
    await proxy.close();
    finish.resolve(true);
    if (!pending.closed)
      await new Promise<void>((resolve) => {
        pending.once('close', resolve);
      });
    expect(connections).toBe(1);
  } finally {
    finish.resolve(true);
    pending.destroy();
    stream.destroy();
    await proxy.close();
    app.closeAllConnections();
    app.close();
  }
});
