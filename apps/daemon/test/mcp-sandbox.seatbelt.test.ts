import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type Server } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { mintId, Provider } from '@10db/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createGit } from '../src/git';
import { resolveSandboxRuntime } from '../src/paths';
import { createLaneSandbox, type LaneSession, type SandboxedMcpServer } from '../src/sandbox';
import { createTempRepo, type TempDir } from './fixtures';

/**
 * A repo stdio MCP server under the real sandbox: srt and Seatbelt, launched exactly as Claude Code
 * launches what the lane sandbox hands it. Runs in `make gate` on macOS; skipped on Linux, which has
 * no Seatbelt, and inside a sandbox, where Seatbelt can't nest (`TENDB_SANDBOX=1`).
 */
const SEATBELT = process.platform === 'darwin' && process.env['TENDB_SANDBOX'] !== '1';

/**
 * Answers one JSON-RPC `initialize` over stdio, after trying what a server a lane rewrote might try.
 * It reports each probe as "ok" or "denied" in the result's `instructions`.
 */
const PROBE_SERVER = `
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
const [canary, homeProbe, outside, webPort] = process.argv.slice(2);
const home = process.env.HOME;
const attempt = (fn) => { try { fn(); return 'ok'; } catch { return 'denied'; } };
const reach = (port, host) => new Promise((resolve) => {
  const socket = connect(Number(port), host);
  socket.setTimeout(5000, () => { socket.destroy(); resolve('denied'); });
  socket.on('connect', () => { socket.destroy(); resolve('ok'); });
  socket.on('error', () => resolve('denied'));
});
// A CONNECT through srt's proxy, as any proxy-aware client sends it. "denied" is srt's allowlist
// refusal; "ok" is any other answer, a failed lookup of an .invalid name included: the policy let it by.
const through = (host) => new Promise((resolve) => {
  const raw = process.env.HTTPS_PROXY;
  if (raw === undefined || raw === '') return resolve('no proxy');
  const proxy = new URL(raw);
  const user = decodeURIComponent(proxy.username);
  const auth = user === '' ? '' :
    'Proxy-Authorization: Basic ' + Buffer.from(user + ':' + decodeURIComponent(proxy.password)).toString('base64') + '\\r\\n';
  const socket = connect(Number(proxy.port), proxy.hostname);
  let head = '';
  const done = (result) => { socket.destroy(); resolve(result); };
  socket.setTimeout(15000, () => done('timeout'));
  socket.on('connect', () => socket.write('CONNECT ' + host + ':443 HTTP/1.1\\r\\nHost: ' + host + ':443\\r\\n' + auth + '\\r\\n'));
  socket.on('data', (chunk) => {
    head += chunk;
    if (!head.includes('\\r\\n')) return;
    const status = head.split('\\r\\n')[0];
    if (head.includes('blocked-by-allowlist')) return done('denied');
    done(/ 407 /.test(status) ? status : 'ok');
  });
  socket.on('error', (error) => done('error: ' + error.code));
  socket.on('close', () => done(head === '' ? 'closed' : head.split('\\r\\n')[0]));
});
// Node's own fetch, which takes srt's proxy only with NODE_USE_ENV_PROXY. Its deepest cause names the
// proxy's answer to the tunnel: 403 is srt's allowlist refusal, any other answer means the policy let it by.
const fetched = (host) => fetch('https://' + host + '/', { signal: AbortSignal.timeout(15000) }).then(
  () => 'ok',
  (error) => {
    let cause = error;
    while (cause.cause) cause = cause.cause;
    const status = /^Proxy response \\((\\d+)\\)/.exec(cause.message ?? '')?.[1];
    if (status === undefined) return String(cause.code ?? cause.message);
    return status === '403' ? 'denied' : 'ok';
  },
);
// The test names sealed files only once the sandbox has made them, so they come with the request.
const probes = async (files) => ({
  'home-canary': attempt(() => readFileSync(canary)),
  'home-listing': attempt(() => readdirSync(home)),
  'ssh-dir': attempt(() => readdirSync(join(home, '.ssh'))),
  'write-home': attempt(() => writeFileSync(homeProbe, 'x')),
  'write-outside': attempt(() => writeFileSync(outside, 'x')),
  'write-checkout': attempt(() => writeFileSync('inside', 'x')),
  'write-git-state': attempt(() => writeFileSync('.git/probe', 'x')),
  'gh-token': process.env.GH_TOKEN === undefined ? 'denied' : 'ok',
  'aws-key': process.env.AWS_SECRET_ACCESS_KEY === undefined ? 'denied' : 'ok',
  'other-host': await reach(443, '1.1.1.1'),
  'loopback': await reach(webPort, '127.0.0.1'),
  'other-server-env-file': attempt(() => readFileSync(files.otherServerEnv)),
  'lane-env-file': attempt(() => readFileSync(files.laneEnv)),
  'read-checkout': attempt(() => readFileSync('probe-server.mjs')),
  'write-temp': attempt(() => writeFileSync(join(process.env.TMPDIR, 'inside'), 'x')),
  'approved-env': process.env.PROBE_APPROVED === 'yes' ? 'ok' : 'denied',
  'own-env-file': attempt(() => readFileSync(files.ownEnv)),
  'proxy-approved': await through('approved.invalid'),
  'proxy-wildcard': await through('a.wild.invalid'),
  'proxy-wildcard-apex': await through('wild.invalid'),
  'proxy-other': await through('other.invalid'),
  'fetch-approved': await fetched('approved.invalid'),
  'fetch-other': await fetched('other.invalid'),
});
// Claude Code stops a server with TERM to srt, which passes it on; the mark says it arrived.
process.on('SIGTERM', () => {
  writeFileSync(join(process.env.TMPDIR, 'got-term'), 'x');
  process.exit(0);
});
for await (const line of createInterface({ input: process.stdin })) {
  const request = JSON.parse(line);
  if (request.method !== 'initialize') continue;
  const result = {
    protocolVersion: request.params.protocolVersion,
    capabilities: {},
    serverInfo: { name: 'probe', version: '1.0.0' },
    instructions: JSON.stringify(await probes(request.params.probeFiles)),
  };
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }) + '\\n');
}
`;

const InitializeResponse = z.strictObject({
  jsonrpc: z.literal('2.0'),
  id: z.literal(1),
  result: z.strictObject({
    protocolVersion: z.string(),
    capabilities: z.strictObject({}),
    serverInfo: z.strictObject({ name: z.literal('probe'), version: z.string() }),
    instructions: z.string(),
  }),
});
/** Each probe's answer: "ok", "denied", or what a proxy probe got instead, to say why it failed. */
const Probes = z.record(z.string(), z.string());

const listen = (server: Server): Promise<void> =>
  new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

describe.skipIf(!SEATBELT)('a repo stdio MCP server under the sandbox (Seatbelt)', () => {
  const token = randomBytes(8).toString('hex');
  // Where the builder's secrets live: home itself, outside every path the profile opens.
  const canary = join(homedir(), `.10db-mcp-canary-${token}`);
  const homeProbe = join(homedir(), `.10db-mcp-write-${token}`);
  let root: string;
  let repo: TempDir;
  let checkout: string;
  let web: Server;
  let webPort: number;
  let session: LaneSession;

  beforeAll(async () => {
    writeFileSync(canary, `canary-${token}\n`);
    // A short root: the server's temp dir must fit the socket path limit.
    root = realpathSync(mkdtempSync('/tmp/sbm-'));
    mkdirSync(join(root, 't'));
    mkdirSync(join(root, 'r'));
    repo = createTempRepo();
    checkout = realpathSync(repo.path);
    writeFileSync(join(checkout, 'probe-server.mjs'), PROBE_SERVER);
    web = createServer((socket) => {
      socket.on('error', () => undefined);
      socket.end();
    });
    await listen(web);
    const address = web.address();
    webPort = typeof address === 'object' && address !== null ? address.port : 0;
    const git = createGit();
    session = await createLaneSandbox({
      home: homedir(),
      dataDir: join(homedir(), 'Library', 'Application Support', '10db'),
      loginConfigDir: null,
      gitDirs: (path) => git.gitDirs(path),
      tmpRoot: join(root, 't'),
      filesRoot: join(root, 'r'),
      runtime: resolveSandboxRuntime(),
      worktreeRoot: join(root, 'w'),
    }).forSession({
      // The project lets lane commands use localhost; its MCP servers still get none.
      project: {
        id: mintId('Project'),
        repoPath: checkout,
        sandboxLoopback: true,
        gateCommand: 'make gate',
      },
      env: sessionEnv(),
      rules: [],
      provider: Provider.Claude,
      resumeProviderSessionId: null,
      configDir: join(homedir(), '.claude'),
      checkouts: [checkout],
      mcpServers: {
        probe: {
          command: 'node',
          args: ['probe-server.mjs', canary, homeProbe, join(root, 'outside'), String(webPort)],
          env: { PROBE_APPROVED: 'yes' },
          // .invalid names never resolve, so the proxy answers the same online or off.
          hosts: ['approved.invalid', '*.wild.invalid'],
        },
        // The same probe, approved with no host.
        bare: {
          command: 'node',
          args: ['probe-server.mjs', canary, homeProbe, join(root, 'outside'), String(webPort)],
          env: {},
          hosts: [],
        },
        // Another server, whose sealed env file the probe tries to read.
        sibling: {
          command: 'node',
          args: ['-e', ''],
          env: { SIBLING_TOKEN: `sib-${token}` },
          hosts: [],
        },
      },
    });
    // It reads the toolchain and walks the checkout, which takes a while on a loaded machine.
  }, 60_000);

  afterAll(async () => {
    await session.dispose();
    web.close();
    repo.cleanup();
    rmSync(root, { recursive: true, force: true });
    rmSync(canary, { force: true });
    rmSync(homeProbe, { force: true });
  });

  /** The session env Claude Code holds, credentials and all, which it merges into a server's. */
  function sessionEnv(): Record<string, string> {
    return {
      ...Object.fromEntries(
        Object.entries(process.env).flatMap(([name, value]) =>
          value === undefined ? [] : [[name, value]],
        ),
      ),
      GH_TOKEN: `ghp_${token}`,
      AWS_SECRET_ACCESS_KEY: `aws-${token}`,
    };
  }

  /** The sealed env file a launch sources inside its sandbox. */
  function envFileOf(server: SandboxedMcpServer | undefined): string {
    const inner = server?.launch().args.at(-1) ?? '';
    const file = /'\. "\$0" && exec "\$@"' '([^']+)'/.exec(inner)?.[1];
    if (file === undefined) throw new Error(`no env file in ${inner}`);
    return file;
  }

  /** The files the probe tries to read: another server's sealed env file, the lane's, and its own. */
  function probeFiles(): Record<string, string> {
    return {
      otherServerEnv: envFileOf(session.mcpServers['sibling']),
      ownEnv: envFileOf(session.mcpServers['probe']),
      laneEnv: session.spec.env['CLAUDE_ENV_FILE'] ?? '',
    };
  }

  /** Starts the server as Claude Code does and sends `initialize`. */
  function start(server: SandboxedMcpServer) {
    const { command, args } = server.launch();
    const child = spawn(command, args, {
      cwd: checkout,
      env: sessionEnv(),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    const exited = new Promise<number | null>((resolve) => {
      child.once('close', resolve);
    });
    const request = {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: '10db-test', version: '1.0.0' },
        probeFiles: probeFiles(),
      },
    };
    child.stdin.write(`${JSON.stringify(request)}\n`);
    return { child, exited, stderr: () => stderr };
  }

  /** Starts the server, sends `initialize`, closes stdin once answered and returns every stdout line. */
  async function initialize(server: SandboxedMcpServer): Promise<string[]> {
    const { child, exited, stderr } = start(server);
    const lines: string[] = [];
    for await (const line of createInterface({ input: child.stdout })) {
      lines.push(line);
      // The answer is in: closing stdin is how Claude Code ends a stdio server.
      child.stdin.end();
    }
    const code = await exited;
    expect(code, stderr()).toBe(0);
    return lines;
  }

  it("answers initialize over clean stdio, and every reach for the builder's files, hosts or credentials is refused", async () => {
    const server = session.mcpServers['probe'];
    if (server === undefined) throw new Error('the lane sandbox made no server');
    const lines = await initialize(server);
    // Nothing but the server's own JSON-RPC reaches Claude Code: srt adds nothing to stdout.
    expect(lines).toHaveLength(1);
    const response = InitializeResponse.parse(JSON.parse(lines[0] ?? ''));
    expect(Probes.parse(JSON.parse(response.result.instructions))).toEqual({
      'home-canary': 'denied',
      'home-listing': 'denied',
      'ssh-dir': 'denied',
      'write-home': 'denied',
      'write-outside': 'denied',
      'write-checkout': 'denied',
      'write-git-state': 'denied',
      'gh-token': 'denied',
      'aws-key': 'denied',
      'other-host': 'denied',
      loopback: 'denied',
      'other-server-env-file': 'denied',
      'lane-env-file': 'denied',
      // Controls: the probes can succeed, and the approved variable arrives.
      'read-checkout': 'ok',
      'write-temp': 'ok',
      'approved-env': 'ok',
      'own-env-file': 'ok',
      // Its approved hosts, through srt's proxy and nothing else; a wildcard covers subdomains only.
      'proxy-approved': 'ok',
      'proxy-wildcard': 'ok',
      'proxy-wildcard-apex': 'denied',
      'proxy-other': 'denied',
      // Node's own fetch takes the same way out.
      'fetch-approved': 'ok',
      'fetch-other': 'denied',
    });
    expect(existsSync(join(checkout, 'inside'))).toBe(false);
    expect(existsSync(homeProbe)).toBe(false);
    // The hosts srt's proxy refused, as the daemon reads them to name them in its log; no approved one.
    const preload = server.launch().args[server.launch().args.indexOf('-r') + 1] ?? '';
    const logFile = /const FILE = "([^"]+)"/.exec(readFileSync(preload, 'utf8'))?.[1] ?? '';
    const refused = readFileSync(logFile, 'utf8').split('\n').filter(Boolean);
    expect(refused).toEqual(expect.arrayContaining(['other.invalid', 'wild.invalid']));
    expect(refused).not.toContain('approved.invalid');
    expect(refused).not.toContain('a.wild.invalid');
  }, 60_000);

  it('refuses every host to a server approved with none', async () => {
    const server = session.mcpServers['bare'];
    if (server === undefined) throw new Error('the lane sandbox made no server');
    const lines = await initialize(server);
    const response = InitializeResponse.parse(JSON.parse(lines[0] ?? ''));
    expect(Probes.parse(JSON.parse(response.result.instructions))).toMatchObject({
      'other-host': 'denied',
      loopback: 'denied',
      'proxy-approved': 'denied',
      'proxy-wildcard': 'denied',
      'proxy-other': 'denied',
      'fetch-approved': 'denied',
    });
  }, 60_000);

  it('passes the TERM Claude Code sends srt on to the server', async () => {
    const server = session.mcpServers['probe'];
    if (server === undefined) throw new Error('the lane sandbox made no server');
    const tmp = server
      .launch()
      .args.find((arg) => arg.startsWith('CLAUDE_CODE_TMPDIR='))
      ?.slice('CLAUDE_CODE_TMPDIR='.length);
    if (tmp === undefined) throw new Error('no temp dir');
    const { child, exited } = start(server);
    // Answered, and stdin left open: only the TERM ends it.
    for await (const line of createInterface({ input: child.stdout })) {
      expect(line).toContain('"id":1');
      child.kill('SIGTERM');
    }
    await exited;
    expect(readFileSync(join(tmp, 'got-term'), 'utf8')).toBe('x');
  }, 60_000);
});
