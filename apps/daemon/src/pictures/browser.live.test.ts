import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { createSocket, type Socket as UdpSocket } from 'node:dgram';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { AppUrl, CopyId, mintId, StoryFailure, type StoryStep } from '@10db/contracts';
import type { Browser } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocketServer } from 'ws';
import { tempDir, waitForAsync, type TempDir } from '../../test/fixtures';
import { systemClock } from '../clock';
import { loadEnv } from '../env';
import { downloadFile, ensurePinned, extractZipWithTar } from '../environment';
import { defaultDataDir } from '../runtime-files';
import type { Logger } from '../log';
import { createLaneBrowsers, launchPlaywrightDriver, systemPortReaders } from '../lane-browser';
import { createLedgerSweep, systemProcessTable, type LedgerSweep } from '../sandbox';
import { BROWSER_PIN } from './browser-pin';
import { createBrowserLaunches } from './browser-ledger';
import { createBrowserHost, type BrowserHost } from './browser-host';
import { ShotOutcome, type PageCamera } from './camera';
import { launchChromium } from './playwright';
import { createPlaywrightCamera } from './playwright-camera';
import { compositeHtml } from './composite-html';
import { APP_NOT_HELD_PROBLEM } from './sign-in-output';
import type { StorageState } from './storage-state';
import { GIF_MAX_BYTES, stepGif } from './story-frames';
import { PNG } from 'pngjs';

// What only the real headless shell can prove (plan A4): that it sends loopback through the daemon's
// proxy under `<-loopback>`, WebSockets by CONNECT; that a redirect of a document or a subresource to
// another loopback port never reaches it; that no UDP goes around the proxy; that its renderer runs
// sandboxed; that its temp profile keeps no cookie of the app; and that the overlays are recognised.

const live = loadEnv(process.env).TENDB_LIVE_BROWSER === '1';
const run = promisify(execFile);

const SPELLINGS = ['localhost', '127.0.0.1', '[::1]'] as const;
/** The dev login's session cookie: a value unique enough to find in any file the browser writes. */
const COOKIE_MARKER = 'dev-session-5f0c2a9e7b1d4c3a';
const VIEWPORT = { width: 800, height: 600 };

/** A logger that keeps every line it is given. */
function recordingLogger(lines: string[]): Logger {
  const write =
    (level: string) =>
    (obj: object, msg?: string): void => {
      lines.push(`${level} ${msg ?? ''} ${JSON.stringify(obj)}`);
    };
  const logger: Logger = {
    debug: write('debug'),
    info: write('info'),
    warn: write('warn'),
    error: write('error'),
    child: () => logger,
  };
  return logger;
}

function listen(server: Server, host: string, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      const address = server.address();
      if (address === null || typeof address === 'string') reject(new Error('no port'));
      else resolve(address.port);
    });
  });
}

/** The "daemon": another loopback port, on IPv4 and IPv6, that counts every connection made to it. */
async function countingDaemon(): Promise<{ port: number; hits: string[]; close(): void }> {
  const hits: string[] = [];
  const handler = (req: IncomingMessage, res: ServerResponse): void => {
    hits.push(`${req.method ?? ''} ${req.url ?? ''}`);
    res.end('daemon');
  };
  const v4 = createServer(handler);
  const v6 = createServer(handler);
  for (const server of [v4, v6]) {
    server.on('connection', () => {
      hits.push('connection');
    });
  }
  // The same port on both loopbacks, so every spelling of loopback reaches it.
  for (let attempt = 0; ; attempt += 1) {
    const port = await listen(v4, '127.0.0.1', 0);
    try {
      await listen(v6, '::1', port);
      return {
        port,
        hits,
        close: () => {
          v4.close();
          v6.close();
        },
      };
    } catch (error) {
      v4.close();
      if (attempt > 5) throw error;
    }
  }
}

/** Requests the fixture app got for `/caption-probe`: markup in a caption would fetch it. */
const captionProbes: string[] = [];

function page(body: string, head = ''): string {
  return `<!doctype html><html><head><meta charset="utf-8">${head}<style>body{margin:0;font:16px sans-serif}</style></head><body>${body}</body></html>`;
}

/** The app: pages for each outcome, and redirects to the daemon's port. */
function appHandler(daemonPort: number, udpPort: number) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    const url = new URL(req.url ?? '/', 'http://app.invalid');
    const html = (body: string, status = 200): void => {
      res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' });
      res.end(body);
    };
    const toDaemon = (spelling: string, path: string): void => {
      res.writeHead(302, { location: `http://${spelling}:${String(daemonPort)}${path}` });
      res.end();
    };
    const [, first = '', second = ''] = url.pathname.split('/');
    switch (first) {
      case 'clean':
        html(
          page(
            '<h1>People</h1><p>Ada, Grace, Barbara</p><p>751 tasks</p><span data-10db-live>Your Mac is very busy</span>',
          ),
        );
        return;
      case 'next-overlay':
        html(
          page(
            '<h1>People</h1>',
            `<script>addEventListener('DOMContentLoaded', () => {
              const portal = document.createElement('nextjs-portal');
              document.body.append(portal);
              portal.attachShadow({ mode: 'open' }).innerHTML =
                '<div data-nextjs-dialog role="dialog">Build Error<br>Module not found: Can\\'t resolve ./missing</div>';
            });</script>`,
          ),
        );
        return;
      case 'next-badge':
        html(
          page(
            '<h1>People</h1>',
            `<script>addEventListener('DOMContentLoaded', () => {
              const portal = document.createElement('nextjs-portal');
              document.body.append(portal);
              portal.attachShadow({ mode: 'open' }).innerHTML = '<div data-nextjs-toast>1 Issue</div>';
            });</script>`,
          ),
        );
        return;
      case 'vite-overlay':
        html(
          page(
            '<h1>People</h1>',
            `<script>addEventListener('DOMContentLoaded', () => {
              const overlay = document.createElement('vite-error-overlay');
              document.body.append(overlay);
              overlay.attachShadow({ mode: 'open' }).innerHTML =
                '<div class="backdrop"><div class="window"><pre class="message">[plugin:vite:import-analysis] Failed to resolve import "./missing"</pre></div></div>';
            });</script>`,
          ),
        );
        return;
      case 'loop':
        html(
          page(
            '<h1>Busy</h1>',
            "<script>addEventListener('load', () => { setTimeout(() => { for (;;) {} }, 50); });</script>",
          ),
        );
        return;
      case 'loading':
        // A skeleton that goes after 800 ms and leaves the page `/loaded` is.
        html(
          page(
            '<div id="sk" class="animate-pulse" style="width:100px;height:20px;background:#ccc"></div>',
            `<script>setTimeout(() => { document.body.innerHTML = '<h1>Loaded</h1>'; }, 800);</script>`,
          ),
        );
        return;
      case 'story':
        html(
          page(
            `<h1>Story</h1><label>Name <input id="n"></label>
            <button id="go" onclick="document.getElementById('out').textContent = 'Hello ' + document.getElementById('n').value">Greet</button>
            <button id="leave" onclick="location.href = '/not-a-page'">Leave</button>
            <p id="out">Nobody yet</p>
            <button onclick="setTimeout(drawTab, 3400)">Open record</button><p id="docs">Closed</p>
            <label>Search <input oninput="search(this.value)"></label><p class="found" hidden></p><p class="found"></p>`,
            `<script>
              let opened = 0;
              // A search that waits for typing to stop by the clock, its answer written in a hidden copy too.
              let typedAt = 0;
              function search(text) { typedAt = Date.now(); setTimeout(() => settle(text), 200); }
              function settle(text) {
                if (Date.now() - typedAt < 200) { setTimeout(() => settle(text), 200); return; }
                for (const found of document.querySelectorAll('.found')) found.textContent = 'Found ' + text;
              }
              function drawTab() {
                // The navigation appears first. Its data arrives in a separate request.
                document.body.setAttribute('aria-busy', 'true');
                setTimeout(() => {
                  document.body.removeAttribute('aria-busy');
                  document.documentElement.style.background = 'rgb(28, 91, 144)';
                }, 1100);
                const tab = document.createElement('button');
                tab.textContent = 'Documents';
                tab.onclick = () => { document.getElementById('docs').textContent = 'Opened ' + ++opened; };
                document.body.append(tab);
              }
            </script>`,
          ),
        );
        return;
      case 'accounts':
        // A list, a record, a tab and a dialog editor: each step replaces what the one before clicked.
        if (second === '') {
          html(page('<h1>Accounts</h1><a href="/accounts/ada">Ada Lovelace</a>'));
          return;
        }
        html(
          page(
            `<h1>Ada Lovelace</h1><div role="tablist"><button role="tab" onclick="billing()">Billing</button></div>
            <div id="panel"><p>Overview</p></div>`,
            `<script>
              const panel = () => document.getElementById('panel');
              function billing() { panel().innerHTML = '<button onclick="edit()">Edit plan</button>'; }
              function edit() { panel().innerHTML = '<div role="dialog" aria-label="Edit plan"><label>Plan name <input value="Team"></label></div>'; }
            </script>`,
          ),
        );
        return;
      case 'not-a-page':
        html(page('<h1>Not a page area</h1>'));
        return;
      case 'caption-probe':
        captionProbes.push(req.url ?? '');
        res.writeHead(404);
        res.end();
        return;
      case 'loaded':
        html(page('<h1>Loaded</h1>'));
        return;
      case 'never-ready':
        html(page('<h1>Busy</h1><div aria-busy="true" style="width:10px;height:10px"></div>'));
        return;
      case 'marked-ready':
        html(
          page(
            '<h1>Busy</h1><div aria-busy="true" style="width:10px;height:10px"></div><p id="ready">Here</p>',
          ),
        );
        return;
      case 'clock':
        html(
          page(
            `<h1 id="now"></h1><script>document.getElementById('now').textContent = new Date().toISOString();</script>`,
          ),
        );
        return;
      case 'denied-late':
        if (url.search) html(page('<h1>Sign in again</h1>'), 403);
        else
          html(
            page(`<script>setTimeout(()=>location.replace('/denied-late?expired=1'),100)</script>`),
          );
        return;
      case 'failed-data':
        html(page(`<script>fetch('/boom/token=demo-value')</script>`));
        return;
      case 'denied':
        html(page('<h1>Sign in again</h1>'), 403);
        return;
      case 'moved-late':
        html(
          page(`<script>setTimeout(() => {
          history.replaceState({}, '', '/signin');
          document.body.innerHTML = '<p id="ready">Sign in again</p>';
        }, 300);</script>`),
        );
        return;
      case 'boom':
        html(page('<h1>Internal Server Error</h1>'), 500);
        return;
      case 'moved':
        res.writeHead(302, { location: '/clean' });
        res.end();
        return;
      case 'away':
        toDaemon(decodeURIComponent(second), '/stolen-document');
        return;
      case 'hop':
        // /hop/<spelling>/<kind>: a subresource redirected to the daemon's port.
        toDaemon(decodeURIComponent(second), `/stolen-${url.pathname.split('/')[3] ?? ''}`);
        return;
      case 'reach': {
        const spelling = decodeURIComponent(second);
        const daemon = `${spelling}:${String(daemonPort)}`;
        const hop = `/hop/${encodeURIComponent(spelling)}`;
        html(
          page(
            `<h1>Reach</h1>
            <img src="${hop}/img"><script src="${hop}/script"></script>
            <img src="http://${daemon}/direct-img">
            <img src="/slow">`,
            `<script>
              fetch('${hop}/fetch').catch(() => {});
              fetch('http://${daemon}/direct-fetch').catch(() => {});
              try { new WebSocket('ws://${daemon}/direct-ws'); } catch {}
            </script>`,
          ),
        );
        return;
      }
      case 'ws-ok':
        html(
          page(
            '<h1>Socket</h1><img src="/slow">',
            `<script>new WebSocket('ws://' + location.host + '/sock');</script>`,
          ),
        );
        return;
      case 'webrtc':
        html(
          page(
            '<h1>RTC</h1><img src="/slow">',
            `<script>
              const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:${String(udpPort)}' }] });
              pc.createDataChannel('x');
              pc.createOffer().then((offer) => pc.setLocalDescription(offer));
            </script>`,
          ),
        );
        return;
      case 'slow':
        setTimeout(() => {
          res.writeHead(200, { 'content-type': 'image/gif' });
          res.end(Buffer.from('R0lGODlhAQABAAAAACw=', 'base64'));
        }, 2_000);
        return;
      case 'login':
        res.writeHead(302, {
          location: '/whoami',
          'set-cookie': `session=${COOKIE_MARKER}; Path=/; HttpOnly; SameSite=Lax; Max-Age=3600`,
        });
        res.end();
        return;
      case 'login-download':
        res.writeHead(200, {
          'content-type': 'application/octet-stream',
          'content-disposition': 'attachment; filename="session.bin"',
        });
        res.end('not a page');
        return;
      case 'login-away':
        toDaemon('localhost', '/stolen-login');
        return;
      case 'whoami':
        if ((req.headers.cookie ?? '').includes(`session=${COOKIE_MARKER}`)) {
          html(page('<h1>Signed in</h1>'));
        } else {
          res.writeHead(302, { location: '/signin' });
          res.end();
        }
        return;
      case 'signin':
        html(page('<h1>Sign in</h1>'));
        return;
      default:
        html(page('<h1>Not found</h1>'), 404);
    }
  };
}

/** Every process running `exe`, with its arguments. */
async function browserProcesses(exe: string): Promise<{ pid: number; args: string }[]> {
  const { stdout } = await run('/bin/ps', ['-axww', '-o', 'pid=,args='], {
    env: { LC_ALL: 'C' },
    maxBuffer: 64 * 1024 * 1024,
  });
  return stdout
    .split('\n')
    .map((line) => /^\s*(\d+)\s(.*)$/.exec(line))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ pid: Number(m[1]), args: m[2] ?? '' }))
    .filter((p) => p.args.startsWith(exe));
}

function filesUnder(dir: string): string[] {
  const found: string[] = [];
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return found;
  }
  for (const name of names) {
    const path = join(dir, name);
    let info;
    try {
      info = statSync(path);
    } catch {
      continue;
    }
    if (info.isDirectory()) found.push(...filesUnder(path));
    else if (info.isFile()) found.push(path);
  }
  return found;
}

/** A loopback HTTP server in a child of its own: its port, its pid, and a way to stop it. */
async function serverChild(env: Record<string, string>): Promise<{
  port: number;
  pid: number;
  child: ChildProcess;
}> {
  const code = `
    const http = require('node:http');
    let hits = 0;
    let cookies = 0;
    let logins = 0;
    const other = 'http://127.0.0.1:' + process.env.OTHER_PORT;
    const server = http.createServer((req, res) => {
      if (req.url === '/count') { res.end(String(hits)); return; }
      if (req.url === '/cookies') { res.end(String(cookies)); return; }
      if (req.url === '/logins') { res.end(String(logins)); return; }
      if (req.url === '/login') { logins += 1; res.end('signed in'); return; }
      hits += 1;
      if (req.headers.cookie !== undefined) cookies += 1;
      if (req.url === '/redirect') {
        res.writeHead(302, { location: other + '/x' });
        res.end();
        return;
      }
      res.setHeader('content-type', 'text/html');
      if (req.url === '/leaks') {
        res.end('<title>leaking</title><img src="' + other + '/img"><script>const ws = new Promise((done) => { const s = new WebSocket("ws://127.0.0.1:' + process.env.OTHER_PORT + '/ws"); s.onopen = done; s.onerror = done; s.onclose = done; }); const got = fetch("' + other + '/x", { credentials: "include" }).catch(() => undefined); Promise.all([ws, got]).then(() => { document.title = "settled"; });</script>');
        return;
      }
      if (req.url === '/fetch-other') {
        res.end('<title>fetcher</title><script>fetch("http://127.0.0.1:' + process.env.OTHER_PORT + '/x").then(() => { document.title = "reached"; }, () => { document.title = "blocked"; });</script>');
        return;
      }
      res.end('<title>' + process.env.TITLE + '</title><h1>ok</h1>');
    });
    // A socket's handshake is a hit too.
    server.on('upgrade', (req, socket) => {
      hits += 1;
      if (req.headers.cookie !== undefined) cookies += 1;
      socket.destroy();
    });
    server.listen(0, '127.0.0.1', () => console.log(server.address().port));
  `;
  const child = spawn(process.execPath, ['-e', code], {
    env: { ...env, PATH: process.env['PATH'] ?? '' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const port = await new Promise<number>((resolve, reject) => {
    child.once('error', reject);
    child.stdout.once('data', (chunk: Buffer) => {
      resolve(Number(chunk.toString().trim()));
    });
  });
  if (child.pid === undefined) throw new Error('no pid');
  return { port, pid: child.pid, child };
}

async function hits(port: number): Promise<number> {
  const response = await fetch(`http://127.0.0.1:${String(port)}/count`);
  return Number(await response.text());
}

describe.skipIf(!live)('the pinned browser, live', () => {
  let dir: TempDir;
  let exe: string;
  let sweep: LedgerSweep;
  let camera: PageCamera;
  let host: BrowserHost<Browser>;
  let daemon: Awaited<ReturnType<typeof countingDaemon>>;
  let app: Server;
  let appUrl: AppUrl;
  let udp: UdpSocket;
  let udpPackets: number;
  let wsOpened: number;
  const logs: string[] = [];

  beforeAll(async () => {
    // The pinned build, fetched into the live tests' own folder and checked against BROWSER_PIN.
    // The live tests' own tools folder, beside the app's, as the agents' live tests use: a newer pin
    // tested here never touches the copy the running app runs.
    exe = await ensurePinned(join(defaultDataDir(), 'live-tests'), BROWSER_PIN, {
      download: downloadFile,
      extract: extractZipWithTar,
    });
    dir = tempDir('browser-live');
    const ledgerRoot = join(dir.path, 'files');
    mkdirSync(ledgerRoot);
    sweep = createLedgerSweep(ledgerRoot, { table: systemProcessTable });
    const logger = recordingLogger(logs);
    host = createBrowserHost({
      dataDir: join(dir.path, 'data'),
      ledgers: { sweep, root: ledgerRoot },
      processes: { table: systemProcessTable },
      clock: systemClock,
      logger,
      launch: launchChromium,
      ensure: () => Promise.resolve(exe),
    });
    camera = createPlaywrightCamera(host, logger);
    daemon = await countingDaemon();
    udpPackets = 0;
    udp = createSocket('udp4');
    udp.on('message', () => {
      udpPackets += 1;
    });
    await new Promise<void>((resolve) => {
      udp.bind(0, '127.0.0.1', resolve);
    });
    app = createServer(appHandler(daemon.port, udp.address().port));
    wsOpened = 0;
    const sockets = new WebSocketServer({ noServer: true });
    app.on('upgrade', (req, socket, head) => {
      sockets.handleUpgrade(req, socket, head, (ws) => {
        wsOpened += 1;
        ws.send('hi');
      });
    });
    appUrl = `http://127.0.0.1:${String(await listen(app, '127.0.0.1', 0))}`;
  }, 15 * 60_000);

  afterAll(async () => {
    await camera.close();
    sweep.stop();
    daemon.close();
    app.close();
    udp.close();
    dir.cleanup();
  });

  const shoot = (
    route: string,
    storageState: Parameters<PageCamera['shoot']>[0]['storageState'] = null,
    more: Partial<Parameters<PageCamera['shoot']>[0]> = {},
  ) =>
    camera.shoot({
      appUrl,
      route,
      viewport: VIEWPORT,
      theme: 'default',
      storageState,
      devUi: null,
      signal: new AbortController().signal,
      ...more,
    });

  it('shoots a clean page, the same bytes twice', async () => {
    const first = await shoot('/clean');
    const second = await shoot('/clean');
    expect(first.outcome).toBe(ShotOutcome.Clean);
    expect(first.png?.length).toBeGreaterThan(1000);
    expect(
      Buffer.from(first.png ?? [])
        .subarray(1, 4)
        .toString(),
    ).toBe('PNG');
    expect(Buffer.from(second.png ?? []).equals(Buffer.from(first.png ?? []))).toBe(true);
  }, 120_000);

  it('waits for a page to be ready, reads one fixed date, and takes a ready selector at its word', async () => {
    // A skeleton that goes away: the shot waits for it and is the page that was loaded.
    const loading = await shoot('/loading', null, { settleMs: 8_000 });
    const loaded = await shoot('/loaded');
    expect(loading.settled).toBe(true);
    expect(Buffer.from(loading.png ?? []).equals(Buffer.from(loaded.png ?? []))).toBe(true);

    // A busy marker that never goes: kept as a shot, unsettled, with the reason.
    const busy = await shoot('/never-ready', null, { settleMs: 1_500 });
    expect(busy.settled).toBe(false);
    expect(busy.settleReason).toBe('busy marker');
    expect(busy.png).not.toBeNull();

    // The project's ready selector replaces the search for loaders; one that never shows is named.
    const marked = await shoot('/marked-ready', null, { readySelector: '#ready' });
    expect(marked.settled).toBe(true);
    const missing = await shoot('/marked-ready', null, {
      readySelector: '#nothing',
      settleMs: 1_500,
    });
    expect(missing.settleReason).toBe('ready selector missing');

    // The page's date is fixed: two shots a while apart show the same time.
    const fixedTime = new Date('2026-01-02T03:04:05.000Z');
    const first = await shoot('/clock', null, { fixedTime });
    const second = await shoot('/clock', null, { fixedTime });
    expect(first.settled).toBe(true);
    expect(Buffer.from(first.png ?? []).equals(Buffer.from(second.png ?? []))).toBe(true);
  }, 120_000);

  it.each([
    ['Next’s error dialog', '/next-overlay', ShotOutcome.Overlay, /Module not found/],
    ['Vite’s error overlay', '/vite-overlay', ShotOutcome.Overlay, /Failed to resolve import/],
  ])(
    'recognises %s, with its text',
    async (_name, route, outcome, text) => {
      const shot = await shoot(route);
      expect(shot.outcome).toBe(outcome);
      expect(shot.overlayText).toMatch(text);
      expect(shot.png).not.toBeNull();
    },
    60_000,
  );

  it('takes Next’s issue badge alone for a clean page', async () => {
    expect((await shoot('/next-badge')).outcome).toBe(ShotOutcome.Clean);
  }, 60_000);

  it('calls a document that answered 500 failed', async () => {
    const shot = await shoot('/boom');
    expect(shot).toMatchObject({
      outcome: ShotOutcome.Failed,
      png: null,
      reason: 'the page answered 500',
    });
  }, 60_000);

  it('discards a denied document or a sign-in page reached during settling', async () => {
    await expect(
      camera.signIn({ appUrl, url: '/denied', signal: new AbortController().signal }),
    ).rejects.toThrow(/403/);
    expect(await shoot('/denied')).toMatchObject({ outcome: ShotOutcome.Failed, png: null });
    await expect(
      camera.signIn({ appUrl, url: '/denied-late', signal: new AbortController().signal }),
    ).rejects.toThrow(/403/);
    expect(await shoot('/denied-late')).toMatchObject({ outcome: ShotOutcome.Failed, png: null });
    expect(await shoot('/failed-data')).toMatchObject({
      outcome: ShotOutcome.Failed,
      png: null,
      reason: "the app's data request answered 500",
    });
    const moved = await shoot('/moved-late', null, { readySelector: '#ready', keepPage: true });
    expect(moved).toMatchObject({ outcome: ShotOutcome.Elsewhere, png: null, fullPng: null });
  }, 60_000);

  it('calls a same-origin redirect elsewhere', async () => {
    expect((await shoot('/moved')).outcome).toBe(ShotOutcome.Elsewhere);
  }, 60_000);

  it.each(SPELLINGS)(
    'calls a document redirected to another port by %s failed, and that port sees nothing',
    async (spelling) => {
      const shot = await shoot(`/away/${encodeURIComponent(spelling)}`);
      expect(shot.outcome).toBe(ShotOutcome.Failed);
      expect(shot.reason).toMatch(/^left the app's address for http:\/\//);
      expect(daemon.hits).toEqual([]);
      // The hop reached the proxy, which refused it: loopback goes through the proxy.
      expect(
        logs.some((l) => l.includes(`${spelling}:${String(daemon.port)}/stolen-document`)),
      ).toBe(true);
    },
    60_000,
  );

  it.each(SPELLINGS)(
    'never lets an image, script, fetch or WebSocket reach another port by %s, redirected or not',
    async (spelling) => {
      const shot = await shoot(`/reach/${encodeURIComponent(spelling)}`);
      expect(shot.outcome).toBe(ShotOutcome.Clean);
      expect(daemon.hits).toEqual([]);
      for (const kind of ['img', 'script', 'fetch']) {
        expect(
          logs.some((l) => l.includes(`${spelling}:${String(daemon.port)}/stolen-${kind}`)),
        ).toBe(true);
      }
    },
    60_000,
  );

  it('tunnels the app’s own WebSocket through the proxy', async () => {
    const before = wsOpened;
    expect((await shoot('/ws-ok')).outcome).toBe(ShotOutcome.Clean);
    expect(wsOpened).toBeGreaterThan(before);
    // By CONNECT: the proxy refuses an upgrade sent any other way.
    const appAuthority = new URL(appUrl).host;
    expect(logs.some((l) => l.includes('opened a tunnel') && l.includes(appAuthority))).toBe(true);
  }, 60_000);

  it('sends no UDP around the proxy', async () => {
    expect((await shoot('/webrtc')).outcome).toBe(ShotOutcome.Clean);
    expect(udpPackets).toBe(0);
  }, 60_000);

  it('refuses a sign-in that redirects to another port, which sees nothing', async () => {
    // Revocation during browser startup must be noticed before opening a credential-bearing URL.
    await expect(
      camera.signIn({
        appUrl,
        url: '/login',
        signal: new AbortController().signal,
        held: () => Promise.resolve(false),
      }),
    ).rejects.toThrow(APP_NOT_HELD_PROBLEM);
    await expect(
      camera.signIn({ appUrl, url: '/login-away', signal: new AbortController().signal }),
    ).rejects.toThrow(/left the app's address/);
    expect(logs.join('\n')).not.toContain('/stolen-login');
    const held = () => Promise.resolve(false);
    expect(await shoot('/clean', null, { held })).toMatchObject({ png: null, cameraFailed: false });
    expect(daemon.hits).toEqual([]);
  }, 60_000);

  it('runs its renderer sandboxed', async () => {
    // A renderer lives only while a page is open: this one loads an image that takes 2 s.
    const pending = shoot('/ws-ok');
    const renderers = await waitForAsync(async () => {
      const found = (await browserProcesses(exe)).filter((p) => p.args.includes('--type=renderer'));
      return found.length > 0 ? found : undefined;
    }, 10_000);
    const all = await browserProcesses(exe);
    expect((await pending).outcome).toBe(ShotOutcome.Clean);
    // Playwright asked for no --no-sandbox, and Chromium hands each sandboxed child its seatbelt.
    expect(all.filter((p) => p.args.includes('--no-sandbox'))).toEqual([]);
    expect(renderers.filter((p) => !p.args.includes('--seatbelt-client='))).toEqual([]);
  }, 60_000);

  it('settles a shot and a sign-in of a page that never stops running, and shoots again after', async () => {
    const hasty = createPlaywrightCamera(host, recordingLogger(logs), { deadlineMs: 8_000 });
    const started = Date.now();
    const shot = await hasty.shoot({
      appUrl,
      route: '/loop',
      viewport: VIEWPORT,
      theme: 'default',
      storageState: null,
      devUi: null,
      signal: new AbortController().signal,
    });
    expect(shot).toMatchObject({ outcome: ShotOutcome.Failed, png: null });
    expect(shot.reason).toMatch(/did not settle/);
    await expect(
      hasty.signIn({ appUrl, url: '/loop', signal: new AbortController().signal }),
    ).rejects.toThrow(/did not settle/);
    expect(Date.now() - started).toBeLessThan(40_000);
    expect((await shoot('/clean')).outcome).toBe(ShotOutcome.Clean);
  }, 90_000);

  it('stops a shot aborted at any moment, long before its page would have loaded', async () => {
    // Launched already: a launch under way runs to its end.
    await shoot('/clean');
    for (const delay of [0, 2, 5, 10, 20, 40]) {
      const controller = new AbortController();
      const started = Date.now();
      const shot = camera.shoot({
        appUrl,
        route: '/ws-ok',
        viewport: VIEWPORT,
        theme: 'default',
        storageState: null,
        devUi: null,
        signal: controller.signal,
      });
      setTimeout(() => {
        controller.abort();
      }, delay);
      await expect(shot).rejects.toThrow(/abort/i);
      // The page holds its load for 2 s; an abort that went unseen would wait it out.
      expect(Date.now() - started).toBeLessThan(1_500);
    }
    const aborted = new AbortController();
    aborted.abort();
    await expect(camera.signIn({ appUrl, url: '/login', signal: aborted.signal })).rejects.toThrow(
      /abort/i,
    );
  }, 60_000);

  it("lets 10db's own dev UI read the daemon with the token it is handed, and write nothing", async () => {
    // The "daemon" answers a read only with the token, as the dev UI's token is held; the "dev UI" draws
    // what the fragment hands it, as 10db's own does: a read, then a write the proxy must refuse.
    const hits: string[] = [];
    let devUiOrigin = '';
    let daemonUrl = '';
    const daemon = createServer((req, res) => {
      hits.push(`${req.method ?? ''} ${req.url ?? ''} ${req.headers.authorization ?? '-'}`);
      res.setHeader('access-control-allow-origin', devUiOrigin);
      res.setHeader('access-control-allow-headers', 'authorization');
      res.setHeader('access-control-allow-methods', 'GET, POST');
      res.end(req.headers.authorization === 'Bearer dev-ui-token' ? 'projects' : 'no');
    });
    const devUi = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(
        page(
          '<h1 id="out">Connecting</h1>',
          `<script>
            // Handed nothing, it tries the daemon anyway, which the browser must refuse.
            const handed = location.hash.startsWith('#tendb=')
              ? JSON.parse(decodeURIComponent(location.hash.slice('#tendb='.length)))
              : { url: '${daemonUrl}', token: 'guessed' };
            const auth = { authorization: 'Bearer ' + handed.token };
            fetch(handed.url + '/projects', { headers: auth })
              .then((r) => r.text())
              .then((t) => { document.getElementById('out').textContent = t; });
            fetch(handed.url + '/passes', { method: 'POST', headers: auth }).catch(() => undefined);
          </script>`,
        ),
      );
    });
    const daemonPort = await listen(daemon, '127.0.0.1', 0);
    const devUiPort = await listen(devUi, '127.0.0.1', 0);
    devUiOrigin = `http://127.0.0.1:${String(devUiPort)}`;
    daemonUrl = `http://127.0.0.1:${String(daemonPort)}`;
    const shootDevUi = (handed: boolean) =>
      camera.shoot({
        appUrl: devUiOrigin,
        route: '/settings',
        viewport: VIEWPORT,
        theme: 'default',
        storageState: null,
        devUi: handed ? { url: daemonUrl, token: 'dev-ui-token' } : null,
        signal: new AbortController().signal,
      });
    try {
      expect((await shootDevUi(true)).outcome).toBe(ShotOutcome.Clean);
      expect(hits).toContain('GET /projects Bearer dev-ui-token');
      // The page did try its write, and the proxy refused it: it never reached the daemon.
      expect(logs.filter((line) => line.includes(`POST ${daemonUrl}/passes`))).not.toEqual([]);
      expect(hits.filter((hit) => !hit.startsWith('GET ') && !hit.startsWith('OPTIONS '))).toEqual(
        [],
      );
      // Any other app is shot as before: the daemon sees nothing of it.
      hits.length = 0;
      await shootDevUi(false);
      expect(hits).toEqual([]);
    } finally {
      daemon.close();
      devUi.close();
    }
  }, 60_000);

  it('says the app did not answer, for a shot and for a sign-in', async () => {
    const closed = createServer();
    const port = await listen(closed, '127.0.0.1', 0);
    await new Promise<void>((resolve) => {
      closed.close(() => {
        resolve();
      });
    });
    const gone = `http://127.0.0.1:${String(port)}`;
    const shot = await camera.shoot({
      appUrl: gone,
      route: '/clean',
      viewport: VIEWPORT,
      theme: 'default',
      storageState: null,
      devUi: null,
      signal: new AbortController().signal,
    });
    expect(shot).toMatchObject({ outcome: ShotOutcome.NoAnswer, reason: 'the app did not answer' });
    await expect(
      camera.signIn({ appUrl: gone, url: '/login', signal: new AbortController().signal }),
    ).rejects.toThrow('the app did not answer');
  }, 60_000);

  it('names a failed sign-in without its token, in the error and in the log', async () => {
    const marker = 'MARKER-IN-QUERY';
    const failure = await camera
      .signIn({
        appUrl,
        url: `/login-download?token=${marker}`,
        signal: new AbortController().signal,
      })
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect(String(failure)).toMatch(/the dev login's address did not load/);
    expect(String(failure)).not.toContain(marker);
    expect(logs.filter((l) => l.includes(marker))).toEqual([]);
  }, 60_000);

  it('signs in, shoots signed in, and keeps the session out of its profile on disk', async () => {
    const state = await camera.signIn({
      appUrl,
      url: `${appUrl}/login`,
      signal: new AbortController().signal,
    });
    expect(state.cookies.find((c) => c.name === 'session')?.value).toBe(COOKIE_MARKER);
    // Signed out, the app sends the page to its sign-in; signed in, it shows it.
    expect((await shoot('/whoami')).outcome).toBe(ShotOutcome.Elsewhere);
    const shot = await shoot('/whoami', state);
    expect(shot.outcome).toBe(ShotOutcome.Clean);
    const processes = await browserProcesses(exe);
    // The launch's temp profile holds no cookie of the app: every shot is a fresh in-memory context.
    const profiles = new Set(
      processes.flatMap((p) => /--user-data-dir=(\S+)/.exec(p.args)?.[1] ?? []),
    );
    expect(profiles.size).toBe(1);
    const files = [...profiles].flatMap(filesUnder);
    expect(files.length).toBeGreaterThan(0);
    expect(files.filter((f) => readFileSync(f).includes(COOKIE_MARKER))).toEqual([]);
  }, 60_000);

  it('draws a mock-up with nothing loaded and no script run', async () => {
    const beacons: string[] = [];
    const beacon = createServer((req, res) => {
      beacons.push(req.url ?? '');
      res.end('');
    });
    const port = await listen(beacon, '127.0.0.1', 0);
    const there = `http://127.0.0.1:${String(port)}`;
    try {
      const drawn = await camera.drawHtml({
        html: `<h1>Cards</h1><img src="${there}/image"><script>new Image().src = '${there}/script';</script>`,
        viewport: VIEWPORT,
        theme: 'default',
        signal: new AbortController().signal,
      });
      expect(drawn.outcome).toBe(ShotOutcome.Clean);
      expect(drawn.png?.length).toBeGreaterThan(1000);
      // The page stays open until its context closes; a late request would have come by now.
      expect(beacons).toEqual([]);
    } finally {
      beacon.close();
    }
  }, 60_000);

  it('keeps the whole page and its text, and draws a composite from multi-megabyte data URLs', async () => {
    const kept = await shoot('/clean', null, { keepPage: true });
    expect(kept.fullPng?.length).toBeGreaterThan(1000);
    expect(kept.ariaText?.length).toBeGreaterThan(0);
    // The declared live element comes first, then the counter whose own text looks live.
    expect(kept.liveBoxes.map((b) => [b.text, b.declared])).toEqual([
      ['Your Mac is very busy', true],
      ['751 tasks', false],
    ]);
    // Noise does not compress: two 1440 by 2000 pictures are about 17 MB of base64 in the page.
    const noise = new PNG({ width: 1440, height: 2000 });
    for (let i = 0; i < noise.data.length; i += 1)
      noise.data[i] = i % 4 === 3 ? 255 : Math.floor(Math.random() * 256);
    const bytes = PNG.sync.write(noise);
    const side = {
      dataUrl: `data:image/png;base64,${bytes.toString('base64')}`,
      width: 1440,
      height: 2000,
    };
    const draw = compositeHtml({
      before: side,
      after: side,
      bands: [{ x: 0, y: 0, width: 1440, height: 2000 }],
      outlines: [{ x: 100, y: 100, width: 300, height: 80, bracket: false }],
      omitted: false,
      caption: 'Button New is now Create Invoice',
    });
    const started = Date.now();
    const drawn = await camera.drawHtml({
      html: draw.html,
      viewport: draw.viewport,
      theme: 'default',
      signal: new AbortController().signal,
    });
    expect(Date.now() - started).toBeLessThan(30_000);
    expect(drawn.outcome).toBe(ShotOutcome.Clean);
    expect(PNG.sync.read(Buffer.from(drawn.png ?? [])).width).toBe(draw.viewport.width);
  }, 120_000);

  it('plays a story on page areas only and draws captions as text', async () => {
    const play = (
      steps: StoryStep[],
      route = '/story',
      flagged: (text: string) => boolean = () => false,
      held?: () => Promise<boolean>,
    ) =>
      camera.playStory({
        ...(held === undefined ? {} : { held }),
        appUrl,
        route,
        steps,
        areaRoutes: ['/story', '/clean'],
        viewport: VIEWPORT,
        theme: 'default',
        storageState: null,
        devUi: null,
        frames: true,
        flagged,
        signal: new AbortController().signal,
      });
    const name = { label: 'Name' };
    const lost = await play(
      [{ action: 'fill', target: name, value: 'Ada', caption: 'Type' }],
      '/story',
      undefined,
      () => Promise.resolve(false),
    );
    expect(lost).toMatchObject({ ok: false, frames: [], cameraFailed: false });
    const replayed = await play([
      { action: 'fill', target: name, value: 'Ada', caption: 'Type a name' },
      { action: 'click', target: { role: 'button', name: 'Greet' }, caption: 'Press Greet' },
    ]);
    expect(replayed.ok).toBe(true);
    expect(replayed.steps.map((s) => s.landed)).toEqual(['/story', '/story']);
    expect(replayed.frames).toHaveLength(3);
    for (const frame of replayed.frames) {
      expect(PNG.sync.read(Buffer.from(frame.png)).width).toBe(800);
    }
    // A caption holding markup is drawn as its own characters: nothing is fetched for it.
    const probed = await play([
      {
        action: 'click',
        target: { role: 'button', name: 'Greet' },
        caption: '<img src="/caption-probe">',
      },
    ]);
    expect(probed.ok).toBe(true);
    expect(captionProbes).toEqual([]);
    // A click that leaves the page areas ends the story, and the path is never kept.
    const left = await play([
      { action: 'click', target: { role: 'button', name: 'Leave' }, caption: 'Leave' },
    ]);
    expect(left).toMatchObject({ ok: false, why: StoryFailure.LandedOff, frames: [] });
    expect(left.steps).toEqual([{ step: 1, ok: false, landed: null, why: StoryFailure.LandedOff }]);
    const none = await play([
      { action: 'click', target: { role: 'button', name: 'Missing' }, caption: 'Nothing' },
    ]);
    expect(none.why).toBe(StoryFailure.NoMatch);
    // A tab drawn well after its click is used on the first play, and clicked once.
    const openRecord: StoryStep[] = [
      { action: 'click', target: { role: 'button', name: 'Open record' }, caption: 'Open it' },
      { action: 'click', target: { role: 'button', name: 'Documents' }, caption: 'Its documents' },
      { action: 'wait_for', target: { text: 'Opened 1' }, caption: 'The documents' },
    ];
    const late = await play(openRecord);
    expect(late).toMatchObject({ ok: true, why: null });
    expect(late.frames).toHaveLength(4);
    // A click's frame shows its control before the press, and the next one the record once its tab is drawn.
    const corners = late.frames.map((f) => [
      ...PNG.sync.read(Buffer.from(f.png)).data.subarray(0, 3),
    ]);
    expect(corners[1]).toEqual([255, 255, 255]);
    expect(corners[2]).toEqual([28, 91, 144]);
    const searched = await play([
      { action: 'fill', target: { label: 'Search' }, value: 'Ada', caption: 'Search for Ada' },
      { action: 'wait_for', target: { text: 'Found Ada' }, caption: 'Ada is found' },
    ]);
    expect(searched).toMatchObject({ ok: true, why: null });
    // Only that intermediate page shows both strings. Its content must pass the scan before the next click.
    const blocked = await play(
      openRecord,
      '/story',
      (text) => text.includes('Documents') && text.includes('Closed'),
    );
    expect(blocked).toMatchObject({ ok: false, why: StoryFailure.Flagged, frames: [] });
    expect(blocked.steps).toEqual([
      { step: 1, ok: true, landed: '/story', why: null },
      { step: 2, ok: false, landed: null, why: StoryFailure.Flagged },
    ]);
  }, 120_000);

  it('reaches an editor behind a list, a record and a tab, and makes its GIF', async () => {
    const play = (last: string) =>
      camera.playStory({
        appUrl,
        route: '/accounts',
        steps: [
          {
            action: 'click',
            target: { role: 'link', name: 'Ada Lovelace' },
            caption: 'Open Ada',
          },
          { action: 'click', target: { role: 'tab', name: 'Billing' }, caption: 'Open Billing' },
          {
            action: 'click',
            target: { role: 'button', name: 'Edit plan' },
            caption: 'Edit the plan',
          },
          { action: 'wait_for', target: { label: last }, caption: 'The plan editor' },
        ],
        areaRoutes: ['/accounts', '/accounts/[id]'],
        viewport: VIEWPORT,
        theme: 'default',
        storageState: null,
        devUi: null,
        frames: true,
        flagged: () => false,
        signal: new AbortController().signal,
      });
    const reached = await play('Plan name');
    expect(reached).toMatchObject({ ok: true, why: null });
    expect(reached.steps.map((s) => s.landed)).toEqual(Array(4).fill('/accounts/ada'));
    // The result, then one a step; the result is the editor, not the list the story started on.
    expect(reached.frames).toHaveLength(5);
    const frames = reached.frames.map((f) => PNG.sync.read(Buffer.from(f.png)));
    expect(frames[0]?.data.equals(frames[1]?.data ?? Buffer.alloc(0))).toBe(false);
    const gif = stepGif(frames);
    expect(Buffer.from(gif).subarray(0, 6).toString()).toBe('GIF89a');
    expect(gif.length).toBeLessThan(GIF_MAX_BYTES);
    // A final target that is not there proves nothing: no frame is kept.
    const missed = await play('Owner');
    expect(missed).toMatchObject({ ok: false, frames: [] });
  }, 120_000);

  it('lets a lane browser reach only its own server, below the routing', async () => {
    const other = await serverChild({ TITLE: 'B page' });
    const own = await serverChild({ TITLE: 'A page', OTHER_PORT: String(other.port) });
    const sessionId = mintId('Session');
    const ownRow = (await systemProcessTable()).find((row) => row.pid === own.pid);
    if (ownRow === undefined) throw new Error('the server child is not in the process table');
    const copy = join(dir.path, 'lane-copy');
    const tempDirOfLane = join(dir.path, 'lane-temp');
    mkdirSync(copy);
    mkdirSync(tempDirOfLane);
    const laneLogs: string[] = [];
    const browsers = createLaneBrowsers({
      dataDir: join(dir.path, 'lane-data'),
      ledgers: { sweep, root: join(dir.path, 'files') },
      processes: { table: systemProcessTable },
      launches: createBrowserLaunches(),
      build: { ready: () => Promise.resolve(exe), fetching: () => false },
      launch: launchPlaywrightDriver,
      readers: systemPortReaders(
        process.env['HOME'] ?? '',
        process.env,
        systemProcessTable,
        systemClock,
      ),
      daemonPort: () => daemon.port,
      clock: systemClock,
      logger: recordingLogger(laneLogs),
    });
    const session = {
      sessionId,
      projectId: mintId('Project'),
      taskId: mintId('Task'),
      workstreamId: mintId('Workstream'),
      copy,
      tempDir: tempDirOfLane,
      fileAccess: {
        checkout: copy,
        home: process.env['HOME'] ?? '',
        protectedReads: [],
        readList: [],
        configDir: copy,
        providerSessionId: null,
        sandboxTemp: { roots: [], own: tempDirOfLane },
      },
      registeredCheckouts: [],
      loopback: true,
      docker: false,
      builderApp: null,
      runtimeApp: null,
      copySignIn: null,
      members: () => [{ pid: own.pid, startedAt: ownRow.startedAt, pgid: ownRow.pgid }],
    };
    const call = <T>(fn: Parameters<typeof browsers.use<T>>[2]) =>
      browsers.use(session, AbortSignal.timeout(55_000), fn);
    try {
      const titleOf = async (url: string) =>
        call((driver) => driver.open(url, undefined, new AbortController().signal));
      const ownPage = await titleOf(`http://127.0.0.1:${String(own.port)}/`);
      expect(ownPage.page?.title).toBe('A page');
      const otherPage = await titleOf(`http://127.0.0.1:${String(other.port)}/`);
      expect(otherPage.page?.title).not.toBe('B page');
      expect(await hits(other.port)).toBe(0);
      const fetcher = await titleOf(`http://127.0.0.1:${String(own.port)}/fetch-other`);
      const settled = await call((driver) => driver.snapshot(new AbortController().signal));
      expect(fetcher.page?.title === 'blocked' || settled.page?.title === 'blocked').toBe(true);
      expect(await hits(other.port)).toBe(0);
      expect([...fetcher.refused, ...settled.refused].join('\n')).toContain(
        `127.0.0.1:${String(other.port)}`,
      );
      const spoof = await titleOf(`http://127.0.0.2:${String(own.port)}/`);
      expect(spoof.refused.join('\n')).toContain('127.0.0.2');
      expect(spoof.page?.url).not.toContain('127.0.0.2');
    } finally {
      await browsers.close();
      own.child.kill();
      other.child.kill();
    }
  }, 120_000);

  it("keeps a copy's sign-in from every server but the copy's app", async () => {
    const other = await serverChild({ TITLE: 'B page' });
    const own = await serverChild({ TITLE: 'A page', OTHER_PORT: String(other.port) });
    const table = await systemProcessTable();
    const rowOf = (pid: number) => {
      const row = table.find((r) => r.pid === pid);
      if (row === undefined) throw new Error('the server child is not in the process table');
      return row;
    };
    const ownRow = rowOf(own.pid);
    const otherRow = rowOf(other.pid);
    const copy = join(dir.path, 'copy-lane');
    const tempDirOfLane = join(dir.path, 'copy-lane-temp');
    const runtimeDir = join(dir.path, 'copy-runtime');
    for (const made of [copy, tempDirOfLane, runtimeDir]) mkdirSync(made);
    // The runtime's ledger names the copy app's process; the lane's own names the other server, which
    // the lane could reach were its browser not signed in.
    const ledgerPath = join(runtimeDir, `10db-proc-${String(process.pid)}-${'c'.repeat(12)}.json`);
    writeFileSync(
      ledgerPath,
      JSON.stringify({
        version: 1,
        kind: 'preview',
        daemonGroup: null,
        members: [{ pid: own.pid, startedAt: ownRow.startedAt, pgid: ownRow.pgid }],
      }),
      { mode: 0o600 },
    );
    const state: StorageState = {
      cookies: [
        {
          name: 'copy-session',
          value: COOKIE_MARKER,
          // No port: the browser itself would send this cookie to any port of the host.
          domain: '127.0.0.1',
          path: '/',
          expires: -1,
          httpOnly: true,
          secure: false,
          sameSite: 'Lax',
        },
      ],
      origins: [],
    };
    const browsers = createLaneBrowsers({
      dataDir: join(dir.path, 'copy-lane-data'),
      ledgers: { sweep, root: join(dir.path, 'files') },
      processes: { table: systemProcessTable },
      launches: createBrowserLaunches(),
      build: { ready: () => Promise.resolve(exe), fetching: () => false },
      launch: launchPlaywrightDriver,
      // As the exchange does: a login runs only on proof the runtime serves the app, and its state is
      // answered only on that proof again.
      copySignIn: async (_projectId, _site, held) => {
        if (!(await held())) return { kind: 'failed', problem: APP_NOT_HELD_PROBLEM };
        await (await fetch(`http://127.0.0.1:${String(own.port)}/login`)).text();
        return (await held())
          ? { kind: 'signed-in', state }
          : { kind: 'failed', problem: APP_NOT_HELD_PROBLEM };
      },
      readers: systemPortReaders(
        process.env['HOME'] ?? '',
        process.env,
        systemProcessTable,
        systemClock,
      ),
      daemonPort: () => daemon.port,
      clock: systemClock,
      logger: recordingLogger([]),
    });
    const taskId = mintId('Task');
    const session = {
      sessionId: mintId('Session'),
      projectId: mintId('Project'),
      taskId,
      workstreamId: mintId('Workstream'),
      copy,
      tempDir: tempDirOfLane,
      fileAccess: {
        checkout: copy,
        home: process.env['HOME'] ?? '',
        protectedReads: [],
        readList: [],
        configDir: copy,
        providerSessionId: null,
        sandboxTemp: { roots: [], own: tempDirOfLane },
      },
      registeredCheckouts: [],
      loopback: true,
      docker: false,
      builderApp: null,
      runtimeApp: { port: own.port, ledgerPath },
      copySignIn: {
        taskId,
        appUrl: AppUrl.parse(`http://127.0.0.1:${String(own.port)}`),
        copy: { copyId: CopyId.parse('3f2a9c4b7e1d'), folder: copy, appUrl: null },
      },
      // The lane's own ledger names both servers: unsigned, it could reach either.
      members: () =>
        [ownRow, otherRow].map(({ pid, startedAt, pgid }) => ({ pid, startedAt, pgid })),
    };
    const call = <T>(fn: Parameters<typeof browsers.use<T>>[2]) =>
      browsers.use(session, AbortSignal.timeout(55_000), fn);
    // A launch whose sign-in outlasts the call's short wait answers "signing in"; the next call joins it.
    const open = (url: string) =>
      waitForAsync(async () => {
        try {
          return await call((driver, _proxy, notes) =>
            driver
              .open(url, undefined, new AbortController().signal)
              .then((answer) => ({ ...answer, notes: [...notes, ...answer.notes] })),
          );
        } catch (error) {
          if (error instanceof Error && error.message.includes('signing the browser in')) {
            return undefined;
          }
          throw error;
        }
      }, 30_000);
    const sawCookie = async (port: number) =>
      Number(await (await fetch(`http://127.0.0.1:${String(port)}/cookies`)).text());
    const logins = async () =>
      Number(await (await fetch(`http://127.0.0.1:${String(own.port)}/logins`)).text());
    const ownUrl = `http://127.0.0.1:${String(own.port)}`;
    try {
      // Signed in: the copy's app is sent the session.
      const first = await open(`${ownUrl}/`);
      expect(first.page?.title).toBe('A page');
      expect(first.notes.join('\n')).toContain("as the copy's dev-login test user");
      // The page, and a favicon when the browser asks for one.
      expect(await sawCookie(own.port)).toBeGreaterThan(0);
      // A page of the other server, which this lane's own ledger names.
      const direct = await open(`http://127.0.0.1:${String(other.port)}/`);
      expect(direct.page?.title).not.toBe('B page');
      // A redirect hop to it.
      const hop = await open(`${ownUrl}/redirect`);
      expect(hop.page?.title).not.toBe('B page');
      // An image, a credentialed fetch and a WebSocket to it from the app's own page.
      await open(`${ownUrl}/leaks`);
      await waitForAsync(
        async () =>
          (await call((driver) => driver.snapshot(new AbortController().signal))).page?.title ===
          'settled',
      );
      // The app's port under another name of the same machine.
      const renamed = await open(`http://localhost:${String(own.port)}/`);
      expect(renamed.page?.title).not.toBe('A page');
      expect(await hits(other.port)).toBe(0);
      expect(await sawCookie(other.port)).toBe(0);
      expect(await logins()).toBe(1);

      // The runtime retires the app while its server still answers and the lane could reach it: the
      // signed-in browser sends it nothing more, and its relaunch runs no login and carries no session.
      const ownHits = await hits(own.port);
      const ownCookies = await sawCookie(own.port);
      writeFileSync(
        ledgerPath,
        JSON.stringify({ version: 1, kind: 'preview', daemonGroup: null, members: [] }),
        { mode: 0o600 },
      );
      await expect(open(`${ownUrl}/`)).rejects.toThrow(APP_NOT_HELD_PROBLEM);
      expect(await hits(own.port)).toBe(ownHits);
      const relaunched = await open(`${ownUrl}/`);
      expect(relaunched.notes).toEqual(
        expect.arrayContaining([
          "the copy's app stopped or changed, so the signed-in browser was closed and its cookies were cleared",
          `10db could not sign this browser in: ${APP_NOT_HELD_PROBLEM}`,
        ]),
      );
      expect(relaunched.page?.title).toBe('A page');
      expect(await sawCookie(own.port)).toBe(ownCookies);
      expect(await logins()).toBe(1);
    } finally {
      await browsers.close();
      own.child.kill();
      other.child.kill();
    }
  }, 120_000);

  it('leaves no browser process once closed', async () => {
    await shoot('/clean');
    expect((await browserProcesses(exe)).length).toBeGreaterThan(0);
    await camera.close();
    expect(await browserProcesses(exe)).toEqual([]);
  }, 60_000);
});
