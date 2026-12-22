import { spawn } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import {
  createServer,
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  DOOR_FRAME_HEADERS,
  DOOR_HEADER,
  DOOR_NO_LINK,
  DOOR_REFUSED_HEADER,
  REVIEW_V,
  ReviewLabel,
  doorSigningInput,
  formatDoorHeader,
  type DoorFrame,
} from '@10db/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WebSocketServer } from 'ws';
import { silentLogger } from '../log';
import { createDoorHost, type DoorHost, type DoorLaunch } from './door-host';
import type { DoorLink, DoorTable } from './table';

/**
 * The door as the daemon runs it, a process of its own on a socket in a temp dir, in front of two
 * stand-in guest servers on loopback ports that record every request they see.
 */

const daemonRoot = resolve(import.meta.dirname, '../..');
const LABEL_A = 'aaaaaaaabbbbbbbbbbcccccccc';
const LABEL_B = 'aaaaaaaaddddddddddeeeeeeee';
const LABEL_EXPIRED = 'aaaaaaaaffffffffffgggggggg';
const LABEL_COUNTED = 'aaaaaaaahhhhhhhhhhiiiiiiii';
const EPOCH = 2;
const QUOTA_FROM = '2026-11-28T00:00:00.000Z';

/** The plain launch: the door's entry from source under tsx, in its own process group. */
const plainLaunch: DoorLaunch = ({ entry, dir }) =>
  Promise.resolve({
    child: spawn(process.execPath, ['--import', 'tsx', entry, dir], {
      cwd: daemonRoot,
      detached: true,
      stdio: 'pipe',
      env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin' },
    }),
    dispose: () => Promise.resolve(),
  });

interface Seen {
  app: string;
  method: string | undefined;
  url: string | undefined;
  headers: IncomingHttpHeaders;
  body: string;
}

const listen = (server: Server): Promise<number> =>
  new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      done(typeof address === 'object' && address !== null ? address.port : 0);
    });
  });

interface Answer {
  status: number | undefined;
  body: string;
  refused?: string | string[] | undefined;
}

/** Answers the pages that wait to be made, as a development server's do the first time. */
let makePages: () => void = () => undefined;

/** A stand-in app's answer: its name, a stream that never ends, or a status Node can't send. */
function answerAs(app: string, request: IncomingMessage, response: ServerResponse): void {
  if (request.url === '/slow') {
    makePages = () => {
      response.writeHead(200, { 'Content-Type': 'text/html' });
      response.end('<head></head>made');
    };
    return;
  }
  if (request.url === '/broken') {
    response.writeHead(500, { 'Content-Type': 'text/html', 'X-Debug': '/Users/sam/shop' });
    response.end('<html>Error at /Users/sam/shop/src/db.ts:4 const password');
    return;
  }
  if (request.url === '/moved') {
    response.writeHead(302, {
      Location: `http://${request.headers.host ?? ''}/page?from=moved`,
      SourceMap: '/page.map',
    });
    response.end();
    return;
  }
  if (request.url === '/stream') {
    response.writeHead(200, { 'Content-Type': 'text/plain' });
    response.write('first\n');
    return;
  }
  if (request.url === '/own-401') {
    response.writeHead(401, { [DOOR_REFUSED_HEADER]: '1', 'Content-Length': '0' });
    response.end();
    return;
  }
  if (request.url === '/status-099') {
    request.socket.end('HTTP/1.1 099 Odd\r\nContent-Length: 0\r\n\r\n');
    return;
  }
  if (request.url === '/page') {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end('<!doctype html><html><head><title>t</title></head><body>hi</body></html>');
    return;
  }
  if (request.url === '/image.png') {
    response.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': '11' });
    response.end('x<head>yy</');
    return;
  }
  response.writeHead(200, { 'Content-Type': 'text/plain' });
  response.end(app);
}

describe('the review door', () => {
  const key = randomBytes(32);
  const seen: Seen[] = [];
  let root: string;
  let host: DoorHost;
  let apps: Server[];
  let ports: number[];
  let pickerFile: string;
  let version = 0;
  let mails = 0;
  const used: { label: string; quotaFrom: string; bytes: number }[] = [];

  const link = (
    label: string,
    port: number,
    at: { epoch?: number; expiresInMs?: number; quotaFrom?: string } = {},
  ): DoorLink => ({
    label: ReviewLabel.parse(label),
    epoch: at.epoch ?? EPOCH,
    expiresAt: new Date(Date.now() + (at.expiresInMs ?? 3_600_000)).toISOString(),
    quotaBytesLeft: 1_000_000,
    quotaFrom: at.quotaFrom ?? QUOTA_FROM,
    shellOrigin: `https://${label}.10db.page`,
    appOrigin: `https://app-${label}.10db.page`,
    adapter: { framing: 'app', serviceWorker: 'refuse', picker: 'inject' },
    browserHosts: ['api.example.com:8443'],
    generations: [
      {
        number: 1,
        state: 'live',
        address: '127.0.0.1',
        port,
        host: `app-${label}.10db.page`,
        route: '/',
        cookies: [],
        folder: '/Users/sam/.10db/worktrees/shop/copy-1',
      },
    ],
  });

  const tableOf = (...links: DoorLink[]): DoorTable => {
    version += 1;
    return { v: 1, version, links };
  };

  /** A request over the door's socket, signed as the Worker signs it unless told otherwise. */
  const send = (input: {
    /** A link's label, or `-` for the install's own request at epoch and generation 0. */
    label: string;
    method?: string;
    path?: string;
    epoch?: number;
    time?: number;
    key?: Buffer;
    unsigned?: boolean;
    headers?: Record<string, string>;
    body?: string;
    onChunk?: (chunk: string) => void;
    onClose?: () => void;
    onHead?: (headers: IncomingHttpHeaders) => void;
  }): Promise<Answer> => {
    const frame: DoorFrame = {
      v: REVIEW_V,
      time: input.time ?? Math.floor(Date.now() / 1000),
      method: input.method ?? 'GET',
      label: input.label === DOOR_NO_LINK ? DOOR_NO_LINK : ReviewLabel.parse(input.label),
      epoch: input.epoch ?? (input.label === DOOR_NO_LINK ? 0 : EPOCH),
      path: input.path ?? '/',
      generation: input.label === DOOR_NO_LINK ? 0 : 1,
      session: '-',
    };
    const mac = createHmac('sha256', input.key ?? key)
      .update(doorSigningInput(frame))
      .digest('hex');
    const headers: Record<string, string> = {
      ...input.headers,
      [DOOR_FRAME_HEADERS.label]: frame.label,
      [DOOR_FRAME_HEADERS.epoch]: String(frame.epoch),
      [DOOR_FRAME_HEADERS.generation]: String(frame.generation),
      [DOOR_FRAME_HEADERS.session]: frame.session,
    };
    if (input.unsigned !== true) headers[DOOR_HEADER] = formatDoorHeader(frame.time, mac);
    return new Promise((done, fail) => {
      const outgoing = httpRequest(
        {
          socketPath: host.socketPath,
          method: frame.method,
          path: frame.path,
          headers,
          agent: false,
        },
        (response) => {
          let body = '';
          response.setEncoding('utf8');
          input.onHead?.(response.headers);
          // A stream the door ends early is an error here; its close is what is checked.
          response.on('error', () => undefined);
          response.on('data', (chunk: string) => {
            body += chunk;
            input.onChunk?.(chunk);
          });
          response.once('close', () => {
            input.onClose?.();
            const refused = response.headers[DOOR_REFUSED_HEADER];
            done({
              status: response.statusCode,
              body,
              ...(refused === undefined ? {} : { refused }),
            });
          });
        },
      );
      outgoing.on('error', fail);
      outgoing.end(input.body);
    });
  };

  /** Raw bytes over the socket, and the status line of what comes back. */
  const raw = (text: string): Promise<string> =>
    new Promise((done, fail) => {
      let data = '';
      const socket = connect(host.socketPath);
      socket.setEncoding('utf8');
      socket.on('data', (chunk: string) => (data += chunk));
      socket.on('close', () => {
        done(data.split('\r\n')[0] ?? '');
      });
      socket.on('error', fail);
      socket.write(text);
    });

  beforeAll(async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), '10db-door-')));
    apps = ['a', 'b'].map((app) =>
      createServer((request, response) => {
        let body = '';
        request.setEncoding('utf8');
        request.on('data', (chunk: string) => (body += chunk));
        request.once('end', () => {
          const { method, url, headers } = request;
          seen.push({ app, method, url, headers, body });
          answerAs(app, request, response);
        });
      }),
    );
    ports = await Promise.all(apps.map(listen));
    pickerFile = join(root, 'review-picker.js');
    writeFileSync(pickerFile, 'window.__picker = 1;\n');
    host = createDoorHost({
      dir: join(root, 'door'),
      launch: plainLaunch,
      ledgerDir: join(root, 'ledger'),
      pickerFile,
      logger: silentLogger,
    });
    await host.start(key);
    host.onMail(() => (mails += 1));
    host.onUsed((line) => used.push(line));
    await host.setTable(
      tableOf(
        link(LABEL_A, ports[0] ?? 0),
        {
          ...link(LABEL_B, ports[1] ?? 0),
          adapter: { ...link(LABEL_B, 0).adapter, picker: 'off' },
        },
        link(LABEL_EXPIRED, ports[0] ?? 0, { expiresInMs: -1_000 }),
      ),
    );
  });

  afterAll(async () => {
    await host.stop();
    for (const app of apps) app.closeAllConnections();
    await Promise.all(apps.map((app) => new Promise((done) => app.close(done))));
    rmSync(root, { recursive: true, force: true });
  });

  beforeEach(() => {
    seen.length = 0;
  });

  it('adds the picker tag and a second policy to a page, and serves picker.js for the link only', async () => {
    const asPage = { 'sec-fetch-dest': 'document', 'accept-encoding': 'gzip' };
    let head: IncomingHttpHeaders = {};
    const onHead = (headers: IncomingHttpHeaders): void => {
      head = headers;
    };
    const page = await send({ label: LABEL_A, path: '/page', headers: asPage, onHead });
    expect(page.body).toBe(
      '<!doctype html><html><head><script src="/__10db/picker.js"></script><title>t</title></head><body>hi</body></html>',
    );
    expect(head['content-length']).toBeUndefined();
    expect(head['content-security-policy']).toBe(
      "default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob: https://api.example.com:8443; connect-src 'self' https://api.example.com:8443; form-action 'self'",
    );
    expect(seen.at(-1)?.headers['accept-encoding']).toBeUndefined();

    const image = await send({ label: LABEL_A, path: '/image.png', onHead });
    expect(image.body).toBe('x<head>yy</');
    expect(head['content-length']).toBe('11');

    // A link that takes no picks still gets the script, which keeps the page from reloading itself, and no shell.
    const path = '/__10db/picker.js';
    const off = await send({ label: LABEL_B, path: '/page', headers: asPage });
    expect(off.body).toContain('picker.js');
    expect((await send({ label: LABEL_B, path })).body).toContain('"shellOrigin":null');

    expect((await send({ label: LABEL_A, path, unsigned: true })).status).toBe(401);
    const stranger = await send({ label: 'aaaaaaaaxxxxxxxxxxzzzzzzzz', path });
    expect(stranger.status).toBe(401);
    expect(stranger.refused).toBe('1');
    const script = await send({ label: LABEL_A, path, onHead });
    expect(script.status).toBe(200);
    expect(head['content-type']).toBe('text/javascript; charset=utf-8');
    expect(script.body).toBe(
      `const __tendbReview = ${JSON.stringify({
        v: 1,
        shellOrigin: `https://${LABEL_A}.10db.page`,
        ownOrigins: [
          `http://app-${LABEL_A}.10db.page`,
          ...['localhost', '127.0.0.1', '[::1]', '0.0.0.0'].map(
            (name) => `http://${name}:${String(ports[0])}`,
          ),
        ],
      })};\nwindow.__picker = 1;\n`,
    );
  });

  it('forwards no unsigned, stale or wrongly signed request', async () => {
    expect((await send({ label: LABEL_A, unsigned: true })).status).toBe(401);
    const stale = Math.floor(Date.now() / 1000) - 61;
    expect((await send({ label: LABEL_A, time: stale })).status).toBe(401);
    expect((await send({ label: LABEL_A, key: randomBytes(32) })).status).toBe(401);
    expect(seen).toEqual([]);
    // A status Node can't send back is a 502, and the door is still up for the next request.
    expect((await send({ label: LABEL_A, path: '/status-099' })).status).toBe(502);
    // The same request, signed, does reach the app.
    expect(await send({ label: LABEL_A })).toEqual({ status: 200, body: 'a' });
    expect(seen.map((s) => s.app)).toEqual(['a', 'a']);
  });

  it('takes a label only to its own instance, with the host pinned and the review cookies out', async () => {
    const headers = {
      Cookie: '__Host-tendb-preview=secret; app=1; __Host-tendb-review=secret',
      'X-Forwarded-For': '203.0.113.9',
      Forwarded: 'for=203.0.113.9;host=evil.example',
      'Cf-Ray': 'abc',
      Host: `127.0.0.1:${String(ports[1] ?? 0)}`,
    };
    expect(await send({ label: LABEL_A, headers })).toEqual({ status: 200, body: 'a' });
    expect(await send({ label: LABEL_B })).toEqual({ status: 200, body: 'b' });
    // A chunked body on a method Node doesn't frame by default stays one request's body.
    const smuggled = 'GET /smuggled HTTP/1.1\r\nHost: elsewhere.example\r\n\r\n';
    const chunked = { 'Transfer-Encoding': 'chunked' };
    const deleted = { label: LABEL_A, method: 'DELETE', headers: chunked, body: smuggled };
    expect(await send(deleted)).toEqual({ status: 200, body: 'a' });
    // A length the request's own `Connection` names is still the length the guest gets.
    const length = String(Buffer.byteLength(smuggled));
    const named = { Connection: 'content-length', 'Content-Length': length };
    const sized = { label: LABEL_A, method: 'DELETE', headers: named, body: smuggled };
    expect(await send(sized)).toEqual({ status: 200, body: 'a' });
    expect(seen.map((s) => s.app)).toEqual(['a', 'b', 'a', 'a']);
    expect(seen[2]).toMatchObject({ method: 'DELETE', url: '/', body: smuggled });
    expect(seen[3]).toMatchObject({ method: 'DELETE', url: '/', body: smuggled });
    const first = seen[0]?.headers ?? {};
    expect(first.host).toBe(`app-${LABEL_A}.10db.page`);
    expect(first.cookie).toBe('app=1');
    expect(
      Object.keys(first).filter((name) => /^(forwarded|x-forwarded-|cf-|x-10db-)/.test(name)),
    ).toEqual([]);
  });

  it("keeps a development server's tools, errors and own address from the reviewer", async () => {
    let head: IncomingHttpHeaders = {};
    const onHead = (headers: IncomingHttpHeaders): void => {
      head = headers;
    };
    expect((await send({ label: LABEL_A, path: '/@fs/etc/hosts' })).status).toBe(404);
    expect(seen).toEqual([]);

    const asPage = { 'sec-fetch-dest': 'iframe' };
    const broken = await send({ label: LABEL_A, path: '/broken', headers: asPage, onHead });
    expect(broken.status).toBe(500);
    expect(broken.body).toContain('The app had an error on this page.');
    expect(`${broken.body}${JSON.stringify(head)}`).not.toMatch(/Users|password/);

    expect((await send({ label: LABEL_A, path: '/moved', onHead })).status).toBe(302);
    expect(head.location).toBe('/page?from=moved');
    expect(head).not.toHaveProperty('sourcemap');

    const headers = {
      Origin: `https://app-${LABEL_A}.10db.page`,
      Referer: `https://app-${LABEL_A}.10db.page/page`,
      'X-Middleware-Subrequest': 'src/middleware',
    };
    await send({ label: LABEL_A, method: 'POST', headers });
    expect(seen.at(-1)?.headers).toMatchObject({
      origin: `http://app-${LABEL_A}.10db.page`,
      referer: `http://app-${LABEL_A}.10db.page/page`,
    });
    expect(seen.at(-1)?.headers).not.toHaveProperty('x-middleware-subrequest');
    await send({ label: LABEL_A, method: 'POST', headers: { Origin: 'https://evil.example' } });
    expect(seen.at(-1)?.headers.origin).toBe('https://evil.example');
  });

  it("hands on the shape of React's debug data from the app's socket and nothing else of it", async () => {
    const said: string[] = [];
    const sockets = new WebSocketServer({ noServer: true });
    const [app] = apps;
    app?.on('upgrade', (request, socket, head) => {
      sockets.handleUpgrade(request, socket, head, (peer) => {
        peer.on('message', () => said.push('something'));
        said.push(request.url ?? '');
        peer.send('{"type":"serverError","errorJSON":"/Users/sam/shop/src/db.ts"}');
        peer.send(Buffer.from('\u0001errors with their source'));
        // Two pages' data at once, a row of the first cut in two.
        peer.send(Buffer.from('\u0000\u0002p11:{"hash":"SEC'));
        peer.send(Buffer.from('\u0000\u0002p21:"SECRET"\n'));
        peer.send(Buffer.from('\u0000\u0002p1RET"}\n'));
        peer.send(Buffer.from('\u0000\u0002p1'));
        peer.close();
      });
    });
    const framed = (text: string): string => `${String.fromCharCode(0, 0, 0, text.length)}${text}`;

    const answer = await send({ label: LABEL_A, path: '/_next/hmr?id=p1&other=2' });
    expect(answer).toEqual({
      status: 200,
      body: ['', '\u0000\u0002p21:""\n', '\u0000\u0002p11:{"hash":""}\n', '\u0000\u0002p1']
        .map(framed)
        .join(''),
    });
    expect(said).toEqual(['/_next/hmr?id=p1']);
    for (const path of [
      '/_next/hmr',
      '/_next/hmr?id=../x',
      '/_next/mcp?id=p1',
      '/x.y/_next/hmr?id=p1',
    ])
      expect((await send({ label: LABEL_A, path })).status, path).toBe(404);
    expect((await send({ label: LABEL_A, method: 'POST', path: '/_next/hmr?id=p1' })).status).toBe(
      404,
    );
    expect(said).toHaveLength(1);
    sockets.close();
  });

  it('shows a page is being made, and gives the next ask what the first one started', async () => {
    const ask = { label: LABEL_A, path: '/slow', headers: { 'sec-fetch-dest': 'iframe' } };
    const waiting = await send(ask);
    expect(waiting.status).toBe(200);
    expect(waiting.body).toContain('Getting this page ready');
    expect(waiting.body).not.toContain('picker.js');
    makePages();
    expect((await send(ask)).body).toMatch(/<head>.*picker\.js.*made/);
    // The app was asked once.
    expect(seen.map((s) => s.url)).toEqual(['/slow']);
  });

  it('refuses an absolute-form target and CONNECT', async () => {
    const target = `127.0.0.1:${String(ports[1] ?? 0)}`;
    expect(await raw(`GET http://${target}/ HTTP/1.1\r\nHost: ${target}\r\n\r\n`)).toBe(
      'HTTP/1.1 400 Bad Request',
    );
    expect(await raw(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`)).toBe(
      'HTTP/1.1 405 Method Not Allowed',
    );
    expect(seen).toEqual([]);
  });

  it('refuses a request signed for an older epoch, and one for an expired link', async () => {
    expect((await send({ label: LABEL_A, epoch: EPOCH - 1 })).status).toBe(401);
    expect((await send({ label: LABEL_EXPIRED })).status).toBe(401);
    expect(seen).toEqual([]);
  });

  it('serves its own paths only as spelled, after slashes and dot segments are resolved', async () => {
    expect((await send({ label: DOOR_NO_LINK, method: 'POST', path: '/__10db/mail' })).status).toBe(
      204,
    );
    await expect.poll(() => mails, { timeout: 5_000 }).toBe(1);
    // A reviewer's session is signed for its link: every spelling of `mail` is refused or the app's.
    for (const path of ['/__10db/mail', '//__10db/mail', '/x/..//__10db/mail', '/./__10db/mail'])
      expect((await send({ label: LABEL_A, method: 'POST', path })).status).toBe(401);
    for (const path of ['/__10db', '/__10DB/mail', '/%255f_10db/mail'])
      expect((await send({ label: LABEL_A, method: 'POST', path })).status).toBe(404);
    expect(seen).toEqual([]);
    // The install's own check and a link's.
    expect((await send({ label: DOOR_NO_LINK, path: '/__10db/hello' })).status).toBe(200);
    expect((await send({ label: LABEL_A, path: '//__10db/hello' })).status).toBe(200);
    expect(mails).toBe(1);
  });

  it('ends the open answers of a link that leaves and one whose epoch moves before the table is reported', async () => {
    const stream = (label: string): { started: Promise<void>; closed: () => boolean } => {
      let first: () => void = () => undefined;
      const started = new Promise<void>((done) => (first = done));
      let closed = false;
      void send({
        label,
        path: '/stream',
        onChunk: () => {
          first();
        },
        onClose: () => {
          closed = true;
        },
      });
      return { started, closed: () => closed };
    };
    const left = stream(LABEL_A);
    const moved = stream(LABEL_B);
    await Promise.all([left.started, moved.started]);
    await host.setTable(tableOf(link(LABEL_B, ports[1] ?? 0, { epoch: EPOCH + 1 })));
    // The door closed its side before it reported the table; the close is on its way here.
    await expect.poll(() => left.closed() && moved.closed(), { timeout: 2_000 }).toBe(true);
    expect((await send({ label: LABEL_A })).status).toBe(401);
    expect((await send({ label: LABEL_B })).status).toBe(401);
    expect(await send({ label: LABEL_B, epoch: EPOCH + 1 })).toEqual({ status: 200, body: 'b' });
  });

  it("marks only its own 401s, and counts a link's bytes from its quotaFrom, not its epoch", async () => {
    const counted = (at: { epoch?: number; quotaFrom?: string } = {}) =>
      link(LABEL_COUNTED, ports[0] ?? 0, at);
    const last = () => used.filter((line) => line.label === LABEL_COUNTED).at(-1);
    await host.setTable(tableOf(counted({ epoch: 1 })));
    expect(last()).toEqual({ label: LABEL_COUNTED, quotaFrom: QUOTA_FROM, bytes: 0 });
    const unsigned = { label: LABEL_COUNTED, epoch: 1, unsigned: true };
    expect(await send(unsigned)).toEqual({ status: 401, body: '', refused: '1' });
    // An app's own 401 reaches the edge as it is, without the door's mark even when the app sets it.
    const own = { label: LABEL_COUNTED, epoch: 1, path: '/own-401' };
    expect(await send(own)).toEqual({ status: 401, body: '' });
    expect(await send({ label: LABEL_COUNTED, epoch: 1 })).toEqual({ status: 200, body: 'a' });
    // Every label's count is reported before a table: a new epoch keeps the count.
    await host.setTable(tableOf(counted({ epoch: 2 })));
    expect(last()).toEqual({ label: LABEL_COUNTED, quotaFrom: QUOTA_FROM, bytes: 1 });
    expect(await send({ label: LABEL_COUNTED, epoch: 2 })).toEqual({ status: 200, body: 'a' });
    const later = '2026-11-29T00:00:00.000Z';
    await host.setTable(tableOf(counted({ epoch: 2, quotaFrom: later })));
    expect(last()).toEqual({ label: LABEL_COUNTED, quotaFrom: later, bytes: 0 });
    expect(used).toContainEqual({ label: LABEL_COUNTED, quotaFrom: QUOTA_FROM, bytes: 2 });
  });
});
