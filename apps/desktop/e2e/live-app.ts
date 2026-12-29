import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { Duplex } from 'node:stream';

/** The value RFC 6455 has a server join to the client's key, so the browser knows a WebSocket answered. */
const WEBSOCKET_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

class LiveAppError extends Error {
  override readonly name = 'LiveAppError';
}

/**
 * A project's app as a dev server is: a page that names the path it was asked for, and a WebSocket the page opens to
 * its own origin, which says so once it is through.
 */
export async function startLiveApp(): Promise<{ readonly url: string; close(): Promise<void> }> {
  const live = new Set<Duplex>();
  const server = createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(
      `<h1>The app at ${(req.url ?? '').replaceAll('<', '&lt;')}</h1><p id="live"></p><script>` +
        `new WebSocket('wss://' + location.host + '/live').onmessage = (event) => {` +
        `document.getElementById('live').textContent = event.data }</script>`,
    );
  });
  server.on('upgrade', (req, socket) => {
    live.add(socket);
    socket.on('close', () => live.delete(socket));
    socket.on('error', () => socket.destroy());
    const accept = createHash('sha1')
      .update(`${req.headers['sec-websocket-key'] ?? ''}${WEBSOCKET_GUID}`)
      .digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: Upgrade\r\n' +
        `sec-websocket-accept: ${accept}\r\n\r\n`,
    );
    const text = Buffer.from('Live reload is on');
    // One whole text frame, short enough for its length to be the second byte.
    socket.write(Buffer.concat([Buffer.from([0x81, text.length]), text]));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new LiveAppError('Not listening');
  return {
    url: `http://127.0.0.1:${String(address.port)}`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        for (const socket of live) socket.destroy();
        server.close(() => {
          resolve();
        });
      }),
  };
}
