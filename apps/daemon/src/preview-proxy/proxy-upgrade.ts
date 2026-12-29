import type { IncomingMessage } from 'node:http';
import { pipeline, type Duplex } from 'node:stream';
import type { SocketRegistry, TicketOwner } from '../devices';
import { PathVerdict, previewPathVerdict } from './path-rule';
import { appTarget, proxyRequestHeaders } from './rewrite-headers';
import { rawPathOf, requestApp } from './proxy-http';

export interface PreviewUpgradeInput {
  readonly appUrl: string;
  /** Who holds the socket, so a revoked device's proxied sockets close with it. */
  readonly owner: TicketOwner;
  readonly sockets: Pick<SocketRegistry, 'add'>;
}

/** A WebSocket close frame (opcode 8, no mask: a server's) carrying a status code and its reason. */
export function closeFrame(code: number, reason: string): Buffer {
  const text = Buffer.from(reason, 'utf8').subarray(0, 123);
  const frame = Buffer.alloc(4 + text.length);
  frame[0] = 0x88;
  frame[1] = 2 + text.length;
  frame.writeUInt16BE(code, 2);
  text.copy(frame, 4);
  return frame;
}

/** The app's status line and headers as sent, repeated headers kept, each line ended; `drop` names headers to leave out. */
function responseHead(answer: IncomingMessage, drop: readonly string[]): string {
  let head = `HTTP/1.1 ${String(answer.statusCode)} ${answer.statusMessage ?? ''}\r\n`;
  for (let i = 0; i + 1 < answer.rawHeaders.length; i += 2) {
    const name = answer.rawHeaders[i] ?? '';
    if (drop.includes(name.toLowerCase())) continue;
    head += `${name}: ${answer.rawHeaders[i + 1] ?? ''}\r\n`;
  }
  return head;
}

/** What a client may send before the app has answered its handshake; a browser sends nothing. */
const EARLY_LIMIT_BYTES = 64 * 1024;

/** Answers a handshake with a status line and ends the socket, which would otherwise stay until the client ends it. */
export function refuseUpgrade(socket: Duplex, line: string): void {
  socket.end(`HTTP/1.1 ${line}\r\nconnection: close\r\ncontent-length: 0\r\n\r\n`, () => {
    socket.destroy();
  });
}

/**
 * Carries one WebSocket upgrade (a dev server's HMR socket) through to the project's dev server: the handshake
 * goes with the same header rewrites as an HTTP request, the app's answer comes back as it is, and the two
 * sockets are then joined byte for byte. The client's socket is held in the registry under its device, which
 * closes it with a proper close frame when the device is revoked.
 */
export function proxyUpgrade(
  req: IncomingMessage,
  client: Duplex,
  head: Buffer,
  input: PreviewUpgradeInput,
): void {
  const path = rawPathOf(req.url);
  if (path === null || previewPathVerdict(path) === PathVerdict.Refuse) {
    refuseUpgrade(client, '404 Not Found');
    return;
  }
  const upstream = requestApp(input.appUrl, {
    method: req.method,
    path: req.url,
    headers: proxyRequestHeaders(req.headers, appTarget(input.appUrl), true),
  });
  let joined: Duplex | undefined;
  let answered = false;
  const release = input.sockets.add(input.owner, {
    close(code, reason) {
      // Before the handshake finishes there is no WebSocket to send a frame on.
      // The socket is destroyed once the frame is out, so a client that never answers cannot hold it open.
      const finish = () => {
        client.destroy();
      };
      if (joined !== undefined) client.end(closeFrame(code, reason), finish);
      else finish();
      upstream.destroy();
      joined?.destroy();
    },
  });
  client.once('close', () => {
    release();
    upstream.destroy();
    joined?.destroy();
  });
  client.on('error', () => {
    client.destroy();
  });
  // Read from the start: a socket nobody reads never says its client has left, so an app that is slow to answer, or
  // never does, would be kept running for a page that is gone.
  const early: Buffer[] = [head];
  let earlyBytes = 0;
  const keepEarly = (chunk: Buffer): void => {
    early.push(chunk);
    earlyBytes += chunk.length;
    if (earlyBytes > EARLY_LIMIT_BYTES) client.destroy();
  };
  const left = (): void => {
    client.destroy();
  };
  client.on('data', keepEarly);
  client.once('end', left);

  upstream.once('upgrade', (answer, appSocket, appHead) => {
    joined = appSocket;
    answered = true;
    appSocket.on('error', () => {
      client.destroy();
    });
    client.write(`${responseHead(answer, [])}\r\n`);
    if (appHead.length > 0) client.write(appHead);
    client.off('data', keepEarly);
    client.off('end', left);
    const sent = Buffer.concat(early);
    if (sent.length > 0) appSocket.write(sent);
    client.pipe(appSocket);
    appSocket.pipe(client);
  });
  // The app answered the handshake with a plain response: it goes back and the socket ends.
  upstream.once('response', (answer) => {
    answered = true;
    // Node has undone any chunking, so the body ends with the connection.
    const dropped = ['connection', 'transfer-encoding'];
    client.write(responseHead(answer, dropped) + 'connection: close\r\n\r\n');
    pipeline(answer, client, () => undefined);
  });
  upstream.once('error', () => {
    if (answered) client.destroy();
    else refuseUpgrade(client, '502 Bad Gateway');
  });
  upstream.end();
}
