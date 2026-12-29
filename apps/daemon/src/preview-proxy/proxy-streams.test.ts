import { Server as HttpServer, createServer, get } from 'node:http';
import { connect, createServer as createTcpServer, type Server } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { SocketRegistry, TicketOwner } from '../devices';
import { proxyHttp, proxyUpgrade } from './index';

const servers: Server[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) {
    if (server instanceof HttpServer) server.closeAllConnections();
    server.close();
  }
});

async function listen(server: Server): Promise<number> {
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  return address.port;
}

const sockets: SocketRegistry = {
  add: () => () => undefined,
  closeDevice: () => undefined,
  closeListener: () => undefined,
};

describe('the preview proxy’s streams', () => {
  it('ends the client’s response when the app drops its own part way', async () => {
    const app = await listen(
      createServer((_req, res) => {
        res.writeHead(200, { 'content-length': '100' });
        res.write('part', () => res.socket?.destroy());
      }),
    );
    const appUrl = `http://127.0.0.1:${String(app)}`;
    const proxy = await listen(
      createServer((req, res) => {
        proxyHttp(req, res, { appUrl });
      }),
    );

    const ended = await new Promise<string>((resolve) => {
      get(`http://127.0.0.1:${String(proxy)}/`, (answer) => {
        answer.resume();
        answer.once('end', () => {
          resolve('whole');
        });
        answer.once('error', () => {
          resolve('cut');
        });
      });
    });
    expect(ended).toBe('cut');
  });

  // Thrown out of an event, Node's refusal would stop the daemon, and with it every running task.
  it.each([
    ['099 x', 'content-length: 0'],
    ['101 x', 'content-length: 0'],
    ['101 Switching Protocols', 'connection: upgrade\r\nupgrade: websocket'],
  ])(
    'answers for an app whose answer, %s with %j, Node would not send on',
    async (line, header) => {
      const app = await listen(
        createTcpServer((socket) => {
          socket.once('data', () => socket.write(`HTTP/1.1 ${line}\r\n${header}\r\n\r\n`));
        }),
      );
      const appUrl = `http://127.0.0.1:${String(app)}`;
      const proxy = await listen(
        createServer((req, res) => {
          proxyHttp(req, res, { appUrl });
        }),
      );
      const status = await new Promise((resolve) => {
        get(`http://127.0.0.1:${String(proxy)}/`, (answer) => {
          answer.resume();
          resolve(answer.statusCode);
        });
      });
      expect(status).toBe(502);
    },
  );

  it('passes a plain answer to an upgrade without the framing Node already undid', async () => {
    const app = await listen(
      createServer().on('upgrade', (_req, socket) => {
        socket.end('HTTP/1.1 200 OK\r\ntransfer-encoding: chunked\r\n\r\n5\r\nhello\r\n0\r\n\r\n');
      }),
    );
    const appUrl = `http://127.0.0.1:${String(app)}`;
    const front = createServer();
    front.on('upgrade', (req, socket, head) => {
      proxyUpgrade(req, socket, head, { appUrl, owner: {} as TicketOwner, sockets });
    });
    const proxy = await listen(front);

    const client = connect(proxy, '127.0.0.1');
    client.write('GET / HTTP/1.1\r\nhost: x\r\nconnection: Upgrade\r\nupgrade: websocket\r\n\r\n');
    let seen = '';
    for await (const chunk of client) seen += String(chunk);
    expect(seen).toContain('200 OK');
    expect(seen.toLowerCase()).not.toContain('transfer-encoding');
    expect(seen.endsWith('\r\n\r\nhello')).toBe(true);
  });
});
