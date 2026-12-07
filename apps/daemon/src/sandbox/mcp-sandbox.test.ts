import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { mintId, Provider } from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createTempRepo, FAKE_SRT, SANDBOXED, type TempDir } from '../../test/fixtures';
import { ManualClock, type Clock } from '../clock';
import { createGit } from '../git';
import { REFUSED_MESSAGE } from './mcp-sandbox';
import {
  createLaneSandbox,
  isEqualOrUnder,
  SandboxProfileError,
  type LaneSession,
  type LaneSessionInput,
  type SandboxRuntime,
} from './index';

const git = createGit();
const Paths = z.array(z.string());
const SrtFile = z.looseObject({
  filesystem: z.strictObject({
    allowWrite: Paths,
    denyWrite: Paths,
    denyRead: Paths,
    allowRead: Paths,
  }),
});
const projectId = mintId('Project');

let root: string;
let home: string;
let tmpRoot: string;
let filesRoot: string;
let repo: TempDir;
let checkout: string;

const SERVER = {
  command: 'node',
  args: ['scripts/mcp.mjs', "it's"],
  env: { DOCS_TOKEN: 'tok-1' },
  hosts: [],
};
/** The variables srt points its child at its proxy with. */
const SRT_PROXY_NAMES = [
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'http_proxy',
  'https_proxy',
  'ALL_PROXY',
  'all_proxy',
  'NO_PROXY',
  'no_proxy',
  'GRPC_PROXY',
  'grpc_proxy',
];

function forSession(
  overrides: Partial<LaneSessionInput> = {},
  runtime: SandboxRuntime = FAKE_SRT,
  extra: { clock?: Clock; log?: { warn(fields: object, message: string): void } } = {},
): Promise<LaneSession> {
  return createLaneSandbox({
    home,
    dataDir: join(home, 'data'),
    loginConfigDir: null,
    tmpRoot,
    filesRoot,
    gitDirs: (path) => git.gitDirs(path),
    systemPrefixes: [],
    runtime,
    worktreeRoot: join(home, 'worktrees'),
    ...extra,
  }).forSession({
    project: {
      id: projectId,
      repoPath: repo.path,
      sandboxLoopback: false,
      gateCommand: 'make gate',
    },
    env: {
      PATH: '/usr/bin:/bin',
      HOME: home,
      LANG: 'en_US.UTF-8',
      ANTHROPIC_API_KEY: 'sk-ant-x',
      GH_TOKEN: 'ghp-x',
      AWS_SECRET_ACCESS_KEY: 'aws-x',
    },
    rules: [{ toolName: 'SandboxNetworkAccess', pattern: 'registry.npmjs.org' }],
    provider: Provider.Claude,
    resumeProviderSessionId: null,
    configDir: join(home, '.claude'),
    checkouts: [repo.path],
    mcpServers: { docs: SERVER },
    ...overrides,
  });
}

/** What the session hands Claude Code for `name`, split into its parts. */
function launchOf(session: LaneSession, name: string) {
  const made = session.mcpServers[name];
  if (made === undefined) throw new Error(`no ${name} server`);
  const server = made.launch();
  const at = server.args.indexOf('--settings');
  const settingsFile = server.args[at + 1] ?? '';
  const inner = server.args.at(-1) ?? '';
  const tmp = server.args.find((arg) => arg.startsWith('CLAUDE_CODE_TMPDIR='))?.split('=')[1];
  if (tmp === undefined) throw new Error('no temp dir');
  const envFile = /'\. "\$0" && exec "\$@"' '([^']+)'/.exec(inner)?.[1];
  if (envFile === undefined) throw new Error(`no env file in ${inner}`);
  const settings: unknown = JSON.parse(readFileSync(settingsFile, 'utf8'));
  const preload = server.args[server.args.indexOf('-r') + 1] ?? '';
  const refusalLog = /const FILE = "([^"]+)"/.exec(readFileSync(preload, 'utf8'))?.[1] ?? '';
  return { server, settingsFile, settings, inner, tmp, envFile, preload, refusalLog };
}

beforeEach(() => {
  // A short root: a temp dir's whole path must fit the socket path limit.
  root = realpathSync(mkdtempSync('/tmp/sbm-'));
  home = join(root, 'home');
  tmpRoot = join(root, 't');
  filesRoot = join(root, 'run');
  mkdirSync(home);
  mkdirSync(tmpRoot);
  mkdirSync(filesRoot);
  repo = createTempRepo();
  checkout = realpathSync(repo.path);
});

afterEach(() => {
  repo.cleanup();
  rmSync(root, { recursive: true, force: true });
});

describe.skipIf(SANDBOXED)("a lane session's repo stdio MCP servers", () => {
  it('launches every one through env -i and srt, so Claude Code never starts the command itself', async () => {
    const session = await forSession({
      mcpServers: { docs: SERVER, other: { command: 'uvx', args: ['x'], env: {}, hosts: [] } },
    });
    try {
      expect(Object.keys(session.mcpServers)).toEqual(['docs', 'other']);
      const { server, settingsFile, tmp, inner, preload } = launchOf(session, 'docs');
      expect(server).toEqual({
        command: '/usr/bin/env',
        args: [
          '-i',
          'PATH=/usr/bin:/bin:/usr/sbin:/sbin',
          `HOME=${home}`,
          `CLAUDE_CODE_TMPDIR=${tmp}`,
          // srt's debug log is how its proxy says which host it refused; the preload carries it out.
          'SRT_DEBUG=1',
          FAKE_SRT.node,
          '-r',
          preload,
          FAKE_SRT.cli,
          '--settings',
          settingsFile,
          '-c',
          inner,
        ],
      });
      // The command is srt's own child, with srt's proxy variables and the sealed file's env, and nothing else.
      const proxy = SRT_PROXY_NAMES.map((name) => `${name}="$${name}"`).join(' ');
      expect(inner.startsWith(`exec /usr/bin/env -i ${proxy} /bin/sh -c `)).toBe(true);
      expect(inner.endsWith(` 'node' 'scripts/mcp.mjs' 'it'\\''s'`)).toBe(true);
      // Its own temp dir, apart from the lane's and the other server's.
      expect(tmp).not.toBe(session.tmpDir);
      expect(launchOf(session, 'other').tmp).not.toBe(tmp);
      expect(tmp.startsWith(`${tmpRoot}/`)).toBe(true);
    } finally {
      await session.dispose();
    }
  });

  it('puts no value on a command line: the approved variables travel in a sealed file', async () => {
    const session = await forSession();
    try {
      const { server, envFile, settingsFile, tmp } = launchOf(session, 'docs');
      expect(JSON.stringify(server)).not.toContain('tok-1');
      // Both sealed files are in the files root, outside every temp dir; the temp dir is the temp root's.
      expect(dirname(envFile)).toBe(filesRoot);
      expect(dirname(settingsFile)).toBe(filesRoot);
      expect(dirname(tmp)).toBe(tmpRoot);
      expect(statSync(envFile).mode & 0o777).toBe(0o400);
      const text = readFileSync(envFile, 'utf8');
      const names = [...text.matchAll(/^export ([A-Za-z_][A-Za-z0-9_]*)=/gm)].map((m) => m[1]);
      expect(names).toEqual(
        expect.arrayContaining(['PATH', 'HOME', 'LANG', 'TMPDIR', 'DOCS_TOKEN', 'TENDB_SANDBOX']),
      );
      for (const secret of ['ANTHROPIC_API_KEY', 'GH_TOKEN', 'AWS_SECRET_ACCESS_KEY'])
        expect(names).not.toContain(secret);
      expect(text).toContain("export DOCS_TOKEN='tok-1'");
      // Node's own fetch goes through srt's proxy only when told to.
      expect(text).toContain("export NODE_USE_ENV_PROXY='1'");
      for (const name of SRT_PROXY_NAMES) expect(names).not.toContain(name);
      expect(text).toContain(`export TMPDIR='${tmp}'`);
    } finally {
      await session.dispose();
    }
  });

  it('writes only its own temp dir, never the checkout, and reads the env file it is given', async () => {
    // A read-list entry over every sandbox root opens none of them.
    const session = await forSession({
      rules: [
        { toolName: 'SandboxNetworkAccess', pattern: 'registry.npmjs.org' },
        { toolName: 'Read', pattern: root },
      ],
      mcpServers: { docs: SERVER, other: { ...SERVER, args: ['other.mjs'] } },
    });
    try {
      const { settings, tmp, envFile } = launchOf(session, 'docs');
      const other = launchOf(session, 'other');
      const { filesystem } = SrtFile.parse(settings);
      expect(filesystem.allowWrite).toEqual([tmp]);
      expect(filesystem.denyWrite).toEqual(
        expect.arrayContaining(['/tmp/claude', '/private/tmp/claude']),
      );
      expect(filesystem.denyRead).toEqual(
        expect.arrayContaining(['/', join(home, '.claude'), tmpRoot, filesRoot]),
      );
      expect(filesystem.allowRead).toEqual(expect.arrayContaining([checkout, tmp, envFile]));
      expect(filesystem.allowRead).not.toContain(root);
      // The other server's env file, its approved values, and the lane's are closed to this one.
      for (const closed of [other.envFile, other.tmp, session.spec.env['CLAUDE_ENV_FILE'] ?? ''])
        expect(
          filesystem.allowRead.filter((open) => isEqualOrUnder(closed, open)),
          closed,
        ).toEqual([]);
      expect(settings).toMatchObject({ allowAppleEvents: false });
    } finally {
      await session.dispose();
    }
  });

  it.each([
    ['off', false],
    ['on', true],
  ])(
    "reaches no host, not even the project's or localhost, with the project's loopback %s",
    async (_name, loopback) => {
      const session = await forSession({
        project: {
          id: projectId,
          repoPath: repo.path,
          sandboxLoopback: loopback,
          gateCommand: 'make gate',
        },
      });
      try {
        // The lane's own commands still reach the project's hosts, and localhost by its switch.
        expect(session.spec.settings.network.allowedDomains).toEqual(['registry.npmjs.org']);
        expect(session.spec.settings.network.allowLocalBinding ?? false).toBe(loopback);
        const { settings, tmp } = launchOf(session, 'docs');
        // No local binding: loopback would reach other sandboxes' proxies, and through them hosts.
        expect(settings).toEqual(
          expect.objectContaining({
            network: {
              allowedDomains: [],
              deniedDomains: [],
              strictAllowlist: true,
              allowMachLookup: ['com.apple.FSEvents', 'com.apple.SystemConfiguration.configd'],
              allowUnixSockets: [tmp],
            },
          }),
        );
      } finally {
        await session.dispose();
      }
    },
  );

  it("reaches exactly the hosts its approval names, never the project's or localhost", async () => {
    const hosts = ['*.docs.example', 'api.example.org'];
    const session = await forSession({
      project: {
        id: projectId,
        repoPath: repo.path,
        sandboxLoopback: true,
        gateCommand: 'make gate',
      },
      mcpServers: { docs: { ...SERVER, hosts }, other: { ...SERVER, hosts: [] } },
    });
    try {
      const { settings, tmp } = launchOf(session, 'docs');
      expect(settings).toEqual(
        expect.objectContaining({
          network: {
            allowedDomains: hosts,
            deniedDomains: [],
            strictAllowlist: true,
            // configd answers the system proxy lookup uv and other HTTP clients make as they start.
            allowMachLookup: ['com.apple.FSEvents', 'com.apple.SystemConfiguration.configd'],
            allowUnixSockets: [tmp],
          },
        }),
      );
      // The session's own commands look up no more than they did.
      expect(session.spec.settings.network.allowMachLookup).toEqual(['com.apple.FSEvents']);
      // Another server's hosts are its own.
      expect(launchOf(session, 'other').settings).toMatchObject({
        network: { allowedDomains: [] },
      });
    } finally {
      await session.dispose();
    }
  });

  it('leaves out a server whose approved value it cannot seal, naming it, and starts the rest', async () => {
    const session = await forSession({
      mcpServers: {
        broken: { ...SERVER, args: ['x.mjs'], env: { DOCS_TOKEN: 'line-one\nline-two' } },
        docs: SERVER,
      },
    });
    try {
      expect(Object.keys(session.mcpServers)).toEqual(['docs']);
      expect(session.mcpFailures.map((failure) => failure.name)).toEqual(['broken']);
      expect(session.mcpFailures[0]?.message).toContain('DOCS_TOKEN');
      // The value itself is never in the report.
      expect(JSON.stringify(session.mcpFailures)).not.toContain('line-one');
      const { settingsFile, tmp, envFile, preload, refusalLog } = launchOf(session, 'docs');
      // Only the lane's own files, the started server's and the daemon's process ledger are left:
      // the failed one's are gone.
      expect(readdirSync(tmpRoot).sort()).toEqual(
        [session.tmpDir, tmp].map((path) => path.slice(tmpRoot.length + 1)).sort(),
      );
      const files = readdirSync(filesRoot);
      expect(
        files.filter((name) => /^10db-proc-[1-9][0-9]*-[0-9a-f]{12}\.json$/.test(name)),
      ).toHaveLength(1);
      expect(files.filter((name) => !name.startsWith('10db-proc-')).sort()).toEqual(
        [settingsFile, envFile, preload, refusalLog, session.spec.env['CLAUDE_ENV_FILE'] ?? '']
          .map((path) => path.slice(filesRoot.length + 1))
          .sort(),
      );
    } finally {
      await session.dispose();
    }
    expect(readdirSync(tmpRoot)).toEqual([]);
    expect(readdirSync(filesRoot)).toEqual([]);
  });

  it('removes each server temp dir, settings file and env file on dispose', async () => {
    const session = await forSession();
    const { settingsFile, tmp, envFile, preload, refusalLog } = launchOf(session, 'docs');
    await session.dispose();
    for (const path of [settingsFile, tmp, envFile, preload, refusalLog])
      expect(existsSync(path)).toBe(false);
    expect(existsSync(session.tmpDir)).toBe(false);
  });

  it('names the server and the host in the daemon log when srt refuses one, once, even the last before the session ends', async () => {
    const clock = new ManualClock();
    const warnings: { fields: object; message: string }[] = [];
    const session = await forSession(
      { mcpServers: { docs: SERVER, other: { ...SERVER, hosts: [] } } },
      FAKE_SRT,
      {
        clock,
        log: {
          warn: (fields, message) => {
            warnings.push({ fields, message });
          },
        },
      },
    );
    const docs = launchOf(session, 'docs');
    const other = launchOf(session, 'other');
    // What the preload writes when srt's proxy refuses a host.
    appendFileSync(docs.refusalLog, 'billing.us-east-1.api.aws\n');
    clock.advance(2000);
    expect(warnings).toEqual([
      {
        fields: { server: 'docs', host: 'billing.us-east-1.api.aws' },
        message: REFUSED_MESSAGE,
      },
    ]);
    appendFileSync(docs.refusalLog, 'billing.us-east-1.api.aws\n');
    appendFileSync(other.refusalLog, 'billing.us-east-1.api.aws\n');
    clock.advance(2000);
    expect(warnings.map((w) => w.fields)).toEqual([
      { server: 'docs', host: 'billing.us-east-1.api.aws' },
      { server: 'other', host: 'billing.us-east-1.api.aws' },
    ]);
    appendFileSync(docs.refusalLog, 'freetier.us-east-1.api.aws\n');
    await session.dispose();
    expect(warnings.at(-1)?.fields).toEqual({ server: 'docs', host: 'freetier.us-east-1.api.aws' });
    expect(clock.pendingTimers()).toBe(0);
  });

  it('seals the preload that runs in srt’s host, and leaves its log writable only by the daemon’s user', async () => {
    const session = await forSession();
    try {
      const { preload, refusalLog } = launchOf(session, 'docs');
      // Both are in the files root, outside every temp dir: no sandbox can swap the code srt's host runs.
      expect(dirname(preload)).toBe(filesRoot);
      expect(dirname(refusalLog)).toBe(filesRoot);
      expect(statSync(preload).mode & 0o777).toBe(0o400);
      expect(statSync(refusalLog).mode & 0o777).toBe(0o600);
      expect(readFileSync(refusalLog, 'utf8')).toBe('');
    } finally {
      await session.dispose();
    }
  });

  it('refuses the session when srt lies where a project can write, and leaves nothing behind', async () => {
    await expect(
      forSession({}, { node: process.execPath, cli: join(checkout, 'srt.mjs') }),
    ).rejects.toThrow(SandboxProfileError);
    expect(readdirSync(tmpRoot)).toEqual([]);
    expect(readdirSync(filesRoot)).toEqual([]);
  });

  it('makes nothing and checks no srt when the repo has no stdio server', async () => {
    const session = await forSession(
      { mcpServers: {} },
      { node: process.execPath, cli: join(checkout, 'srt.mjs') },
    );
    try {
      expect(session.mcpServers).toEqual({});
    } finally {
      await session.dispose();
    }
  });
});
