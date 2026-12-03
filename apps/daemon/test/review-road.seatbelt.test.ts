import { execFile, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer, get } from 'node:http';
import { createServer, type Server } from 'node:net';
import { homedir, networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { silentLogger } from '../src/log';
import { resolveSandboxRuntime } from '../src/paths';
import { createDoorHost, gateDoorLaunch, type DoorLaunch } from '../src/review-door';
import { KeychainService, REVIEW_DOOR_KEY_ACCOUNT, type Keychain } from '../src/environment';
import { cloudflaredProfile, createTunnel } from '../src/review-tunnel';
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

const listen = (server: Server, port = 0, host = '127.0.0.1'): Promise<number> =>
  new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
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
      pickerFile: null,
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

  it("leaves no token on disk when cloudflared's launch throws", async () => {
    const dataDir = join(root, 'Library', 'Application Support', '10db');
    const keychain: Keychain = {
      service: KeychainService.Dev,
      read: () => null,
      readAsync: (account) =>
        Promise.resolve(
          account === REVIEW_DOOR_KEY_ACCOUNT ? randomBytes(32).toString('base64') : `t-${token}`,
        ),
      write: () => undefined,
      remove: () => undefined,
      items: () => Promise.resolve([]),
    };
    const tunnel = createTunnel({
      dataDir,
      keychain,
      door: createDoorHost({
        dir: join(root, '.10db', 'review-door'),
        launch,
        ledgerDir: dataDir,
        pickerFile: null,
        logger: silentLogger,
      }),
      logger: silentLogger,
      launch: () => {
        throw new Error('sandbox-exec is missing');
      },
      ensure: () => Promise.resolve('/usr/bin/true'),
      lookup: () => Promise.reject(new Error('no network in tests')),
    });
    const letGo = tunnel.hold();
    try {
      await vi.waitFor(
        () => {
          // The launch's own words may name a path, so the refusal gives a code instead.
          expect(tunnel.status().refusal).toBe('cloudflared did not start (Error)');
        },
        { timeout: 30_000, interval: 50 },
      );
      expect(
        readdirSync(join(dataDir, 'review-tunnel')).filter((f) => f.startsWith('token')),
      ).toEqual([]);
    } finally {
      letGo();
      await tunnel.stop();
    }
  }, 60_000);
});

/** What a client run under a profile got: its exit status and what it printed. */
const underProfile = (
  profile: string,
  file: string,
  args: readonly string[],
): Promise<{ status: number; text: string }> =>
  new Promise((resolve) => {
    execFile(
      '/usr/bin/sandbox-exec',
      ['-f', profile, file, ...args],
      { timeout: 20_000 },
      (error, stdout, stderr) => {
        const status = error === null ? 0 : typeof error.code === 'number' ? error.code : -1;
        resolve({ status, text: `${stdout}${stderr}` });
      },
    );
  });

describe.skipIf(!SEATBELT)("cloudflared's profile (Seatbelt)", () => {
  const token = randomBytes(8).toString('hex');
  let root: string;
  const servers: Server[] = [];

  beforeAll(() => {
    // Under home, outside every path the profile opens.
    root = realpathSync(mkdtempSync(join(homedir(), '.10db-tunnel-')));
    writeFileSync(join(root, 'canary'), `canary-${token}\n`);
  });

  afterAll(() => {
    for (const server of servers) server.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("reaches the door's socket and no loopback listener, and reads no file in the home folder", async () => {
    const answer = (): Server => {
      const server = createServer((socket) => {
        socket.on('error', () => undefined);
        socket.end('ok');
      });
      servers.push(server);
      return server;
    };
    const v4 = await listen(answer());
    const v6 = await listen(answer(), 0, '::1');
    // On every IPv4 address, so the Mac's own LAN address answers on 7844 too, and on IPv6 loopback.
    await listen(answer(), 7844, '0.0.0.0');
    await listen(answer(), 7844, '::1');
    const own = Object.values(networkInterfaces())
      .flat()
      .find((address) => address?.family === 'IPv4' && !address.internal)?.address;
    expect(own, "the Mac's own non-loopback IPv4 address").toBeDefined();
    const ownAddress = own ?? '';
    const doorSocket = join(root, 'door.sock');
    const door = createHttpServer((_request, response) => response.end(`door-${token}`));
    servers.push(door);
    await new Promise<void>((resolve) => door.listen(doorSocket, resolve));

    const profileFor = (executable: string): string => {
      const file = join(root, `${executable.split('/').pop() ?? 'client'}.sb`);
      writeFileSync(file, cloudflaredProfile({ doorSocket, executable }));
      return file;
    };
    const nc = profileFor('/usr/bin/nc');
    const curl = profileFor('/usr/bin/curl');
    const dial = (profile: string, ...args: string[]) =>
      underProfile(profile, '/usr/bin/nc', ['-v', '-z', '-w', '5', ...args]);

    // Outside the profile every listener answers, so a refusal inside it is the profile's.
    writeFileSync(join(root, 'open.sb'), '(version 1)\n(allow default)\n');
    expect((await dial(join(root, 'open.sb'), '127.0.0.1', '7844')).status).toBe(0);
    expect((await dial(join(root, 'open.sb'), ownAddress, '7844')).status).toBe(0);
    expect((await dial(join(root, 'open.sb'), '::1', '7844')).status).toBe(0);

    for (const [host, port] of [
      ['127.0.0.1', String(v4)],
      ['::1', String(v6)],
      ['127.0.0.1', '7844'],
      ['::1', '7844'],
      [ownAddress, '7844'],
    ] as const) {
      const got = await dial(nc, host, port);
      expect(got.status, `${host} port ${port}`).not.toBe(0);
      // The connect itself was refused, not nc's exec, which prints the same words.
      expect(got.text).toMatch(/connectx to .* failed: Operation not permitted/);
    }
    const home = await underProfile(curl, '/usr/bin/curl', [
      '-sS',
      `file://${join(root, 'canary')}`,
    ]);
    expect(home.text).not.toContain(`canary-${token}`);
    const reached = await underProfile(curl, '/usr/bin/curl', [
      '-sS',
      '--max-time',
      '5',
      '--unix-socket',
      doorSocket,
      'http://door/',
    ]);
    expect(reached.text).toBe(`door-${token}`);
  }, 60_000);
});
