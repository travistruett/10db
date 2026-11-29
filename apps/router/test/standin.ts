import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { buildShellModule } from '../scripts/build-shell.ts';
import { createCloudflareStandin, type CloudflareStandin } from './cloudflare-standin.ts';
import { forwardToSocket } from './unix-forward.ts';

// The built Worker under Miniflare, with generated secrets and stand-ins for Cloudflare's API and the
// tunnel: a fetch of `t-<install>.<domain>` goes to the Unix socket its ingress names, or to the handler a
// test passes. The shell and the app stay one site on `*.review.localhost`, served on a loopback port.

const ROUTER = fileURLToPath(new URL('..', import.meta.url));
export const STANDIN_DOMAIN = 'review.localhost';
const LOOPBACK = '127.0.0.1';
/** The control API's name, which reaches it only through a lookup or a `Host` header. */
const CONTROL_HOST = `control.${STANDIN_DOMAIN}`;

export interface StandinOptions {
  /** Answers every fetch of the tunnel's name instead of the socket its ingress names. */
  tunnel?: (request: Request) => Promise<Response>;
}

export interface StandinRequest {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

export interface Standin {
  /** The control API's origin by name, `http://control.review.localhost:<port>`, served on 127.0.0.1. */
  url: string;
  setupKey: string;
  domain: string;
  port: number;
  /** Where Miniflare keeps the Durable Objects' SQLite files. */
  persistDir: string;
  cloudflare: CloudflareStandin;
  /** Requests the Worker made of any host but Cloudflare's API and a tunnel's name. */
  strayFetches: string[];
  /** A request to the Worker, under any of its host names. */
  fetch(url: string, init?: StandinRequest): Promise<Response>;
  close(): Promise<void>;
}

async function compatibilityDate(): Promise<string> {
  const text = await readFile(join(ROUTER, 'wrangler.jsonc'), 'utf8');
  // The file's comments are whole lines.
  const config = z
    .object({ compatibility_date: z.string() })
    .parse(JSON.parse(text.replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1')));
  return config.compatibility_date;
}

async function bundleWorker(): Promise<string> {
  const shell = await buildShellModule();
  const result = await build({
    entryPoints: [join(ROUTER, 'src', 'worker.ts')],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2024',
    conditions: ['workerd', 'worker', 'browser'],
    mainFields: ['module', 'main'],
    external: ['cloudflare:*'],
    write: false,
    logLevel: 'silent',
    plugins: [
      {
        name: 'shell-assets',
        setup(plugin) {
          plugin.onResolve({ filter: /^10db:shell-assets$/ }, () => ({
            path: 'shell-assets',
            namespace: 'shell-assets',
          }));
          plugin.onLoad({ filter: /.*/, namespace: 'shell-assets' }, () => ({
            contents: shell,
            loader: 'js',
          }));
        },
      },
    ],
  });
  const [output] = result.outputFiles;
  if (output === undefined) throw new Error('esbuild wrote no Worker bundle');
  return output.text;
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, LOOPBACK, () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      server.close(() => {
        resolve(port);
      });
    });
  });
}

export async function startStandin(options: StandinOptions = {}): Promise<Standin> {
  const [script, date, port] = await Promise.all([bundleWorker(), compatibilityDate(), freePort()]);
  const persistDir = await mkdtemp(join(tmpdir(), '10db-router-'));
  const cloudflare = createCloudflareStandin();
  const strayFetches: string[] = [];
  const setupKey = randomBytes(32).toString('base64url');
  const tunnelSuffix = `.${STANDIN_DOMAIN}`;

  async function outbound(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.hostname === 'api.cloudflare.com') return cloudflare.handle(request);
    if (url.hostname.startsWith('t-') && url.hostname.endsWith(tunnelSuffix)) {
      if (options.tunnel !== undefined) return options.tunnel(request);
      const service = [...cloudflare.tunnels.values()]
        .map((tunnel) => tunnel.ingress.get(url.hostname))
        .find((found) => found !== undefined);
      // No connector for this name: what Cloudflare answers then.
      if (!service?.startsWith('unix:')) {
        return new Response('no connector', { status: 530 });
      }
      try {
        return await forwardToSocket(service.slice('unix:'.length), request);
      } catch {
        return new Response('connector error', { status: 502 });
      }
    }
    strayFetches.push(request.url);
    return new Response('the stand-in refuses this host', { status: 502 });
  }

  const miniflare = new Miniflare(
    convertV4MiniflareOptions({
      host: LOOPBACK,
      port,
      modules: [{ type: 'ESModule', path: join(ROUTER, 'worker.js'), contents: script }],
      compatibilityDate: date,
      bindings: {
        DOMAIN: STANDIN_DOMAIN,
        CF_ACCOUNT_ID: cloudflare.accountId,
        CF_ZONE_ID: cloudflare.zoneId,
        CONTROL_HOST,
        PUBLIC_SCHEME: 'http',
        PUBLIC_PORT: String(port),
        LABEL_KEY: randomBytes(32).toString('base64url'),
        SESSION_KEY: randomBytes(32).toString('base64url'),
        SETUP_KEY: setupKey,
        CF_API_TOKEN: randomBytes(32).toString('base64url'),
      },
      durableObjects: { INSTALL: { className: 'Install', useSQLite: true } },
      outboundService: outbound,
      resourcePersistencePath: persistDir,
    }),
  );
  await miniflare.ready;
  return {
    url: `http://${CONTROL_HOST}:${String(port)}`,
    setupKey,
    domain: STANDIN_DOMAIN,
    port,
    persistDir,
    cloudflare,
    strayFetches,
    fetch: async (url, init) => {
      const response = await miniflare.dispatchFetch(url, { ...init, redirect: 'manual' });
      // Miniflare's Response is its own undici's; the tests read it as the platform's.
      const headers = new Headers();
      for (const [name, value] of response.headers) headers.append(name, value);
      const empty = [101, 204, 205, 304].includes(response.status);
      const body = empty ? null : await response.arrayBuffer();
      return new Response(body, { status: response.status, headers });
    },
    close: async () => {
      await miniflare.dispose();
      await rm(persistDir, { recursive: true, force: true });
    },
  };
}
