import type { ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { get } from 'node:http';
import { createServer, type Server } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { silentLogger } from '../src/log';
import { resolveSandboxRuntime } from '../src/paths';
import { createDoorHost, gateDoorLaunch, type DoorLaunch } from '../src/review-door';
import { claimSandboxTempRoot, ensurePrivateRoot, laneTempRoot } from '../src/sandbox';

/**
 * The review door under its launch: srt and Seatbelt, with the profile the daemon builds. Skipped on
 * Linux, which has no Seatbelt, and inside a sandbox, where Seatbelt can't nest (`TENDB_SANDBOX=1`).
 */
const SEATBELT = process.platform === 'darwin' && process.env['TENDB_SANDBOX'] !== '1';

/** What a program under the launch tried: its socket, a loopback port and a file outside its folder. */
const PROBE = `
import { readFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { join } from 'node:path';
const dir = process.argv[2];
const { port, outside } = JSON.parse(readFileSync(join(dir, 'probe.json'), 'utf8'));
const result = {};
try {
  result.outside = readFileSync(outside, 'utf8');
} catch (error) {
  result.outside = error.code;
}
const server = createServer();
result.bound = await new Promise((resolve) => {
  server.once('error', (error) => resolve(error.code));
  server.listen(join(dir, 'door.sock'), () => resolve('ok'));
});
result.loopback = await new Promise((resolve) => {
  let data = '';
  const socket = connect(port, '127.0.0.1');
  socket.on('data', (chunk) => (data += chunk));
  socket.on('end', () => resolve(data));
  socket.on('error', (error) => resolve(error.code));
});
process.stdout.write(JSON.stringify(result) + '\\n');
server.close();
`;

const listen = (server: Server): Promise<number> =>
  new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve(typeof address === 'object' && address !== null ? address.port : 0);
    });
  });

/** What the child printed on stdout by the time it exited. */
const output = (child: ChildProcess): Promise<string> =>
  new Promise((resolve) => {
    let text = '';
    child.stdout?.on('data', (chunk: Buffer) => (text += chunk.toString()));
    child.once('exit', () => {
      resolve(text);
    });
  });

/** The status a GET over the door's socket gets. */
const statusOver = (socketPath: string): Promise<number | undefined> =>
  new Promise((resolve, reject) => {
    get({ socketPath, path: '/' }, (response) => {
      response.resume();
      resolve(response.statusCode);
    }).on('error', reject);
  });

describe.skipIf(!SEATBELT)('the review door under its launch (Seatbelt)', () => {
  const token = randomBytes(8).toString('hex');
  let root: string;
  let claim: ReturnType<typeof claimSandboxTempRoot>;
  let web: Server;
  let webPort: number;
  let launch: DoorLaunch;

  beforeAll(async () => {
    // Under home, outside every path the profile opens: `/tmp` is a system read.
    root = realpathSync(mkdtempSync(join(homedir(), '.10db-road-')));
    writeFileSync(join(root, 'canary'), `canary-${token}\n`);
    const tmpRoot = ensurePrivateRoot(laneTempRoot());
    claim = claimSandboxTempRoot(tmpRoot);
    web = createServer((socket) => {
      socket.on('error', () => undefined);
      socket.end('ok');
    });
    webPort = await listen(web);
    // A home of its own, laid out as the app's: the door's folder is a protected read there, and the
    // builder's real toolchains are not read.
    launch = gateDoorLaunch({
      home: root,
      dataDir: join(root, 'Library', 'Application Support', '10db'),
      loginConfigDir: null,
      tmpRoot,
      filesRoot: join(root, 'r'),
      codexLaneTempRoot: join(root, 'l'),
      log: silentLogger,
      runtime: resolveSandboxRuntime(),
    });
    mkdirSync(join(root, 'r'), { mode: 0o700 });
  });

  afterAll(() => {
    claim.release();
    web.close();
    rmSync(root, { recursive: true, force: true });
  });

  it('binds its socket, reaches a loopback listener and reads no file outside its folder', async () => {
    // The door itself, from source under tsx, as the host starts it.
    const dir = join(root, '.10db', 'review-door');
    const host = createDoorHost({
      dir,
      launch,
      ledgerDir: join(root, 'ledger'),
      logger: silentLogger,
    });
    await host.start(randomBytes(32));
    try {
      await host.setTable({ v: 1, version: 1, links: [] });
      expect(await statusOver(host.socketPath)).toBe(401);
    } finally {
      await host.stop();
    }

    // A program of its own under the same launch, in the same folder, as the bundle's one file runs.
    writeFileSync(
      join(dir, 'probe.json'),
      JSON.stringify({ port: webPort, outside: join(root, 'canary') }),
    );
    const entry = join(root, 'probe.mjs');
    writeFileSync(entry, PROBE);
    const probe = await launch({ entry, dir });
    try {
      probe.child.stdin?.end();
      const result: unknown = JSON.parse(await output(probe.child));
      expect(result).toEqual({ outside: 'EPERM', bound: 'ok', loopback: 'ok' });
    } finally {
      await probe.dispose();
    }
  }, 60_000);
});
