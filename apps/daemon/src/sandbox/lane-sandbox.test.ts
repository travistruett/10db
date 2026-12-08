import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { CopyId, CopyName, mintId, Provider } from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createTempRepo,
  FAKE_SRT,
  isolatedGitEnv,
  SANDBOXED,
  tempDir,
  type TempDir,
} from '../../test/fixtures';
import { ManualClock } from '../clock';
import { projectAtCheckout } from '../delivery';
import { pinnedToolsRoot, SECRET_VARIABLES } from '../environment';
import { createGit } from '../git';
import {
  codexLaneTempRoot,
  createGateSandbox,
  createLaneSandbox,
  fileAccessJudge,
  MAX_SANDBOX_TMP_BYTES,
  readAccess,
  sandboxFilesRoot,
  SandboxProfileError,
  SandboxTempDirError,
  SYSTEM_READS,
  writeAccess,
  type LaneProcessSetup,
  type LaneSandbox,
  type LaneSession,
  type LaneSessionInput,
} from './index';
import type { LaneSandboxDeps } from './lane-sandbox';
import type { SetupInput } from './setup-input';
import { childListingGrant, listingDir, listingGrant } from './profile';
import { secretFilesIn } from './project-access';
import { isEqualOrUnder } from './protected-reads';
import { parseReadPattern } from './read-patterns';

const git = createGit();
const projectId = mintId('Project');

let root: string;
let home: string;
let dataDir: string;
let tmpRoot: string;
let filesRoot: string;
let lanesRoot: string;
let repo: TempDir;
let checkout: string;

function sandbox(
  overrides: {
    loginConfigDir?: string | null;
    loginCodexHome?: string | null;
    log?: LaneSandboxDeps['log'];
    gitDirs?: LaneSandboxDeps['gitDirs'];
    laneWritableRoots?: readonly string[];
    codexLaneTempRoot?: string;
    containerWork?: LaneSandboxDeps['containerWork'];
    copyName?: LaneSandboxDeps['copyName'];
  } = {},
): LaneSandbox {
  return createLaneSandbox({
    ...(overrides.containerWork === undefined ? {} : { containerWork: overrides.containerWork }),
    ...(overrides.copyName === undefined ? {} : { copyName: overrides.copyName }),
    home,
    dataDir,
    loginConfigDir: overrides.loginConfigDir ?? null,
    ...(overrides.loginCodexHome === undefined ? {} : { loginCodexHome: overrides.loginCodexHome }),
    ...(overrides.log === undefined ? {} : { log: overrides.log }),
    tmpRoot,
    filesRoot,
    codexLaneTempRoot: overrides.codexLaneTempRoot ?? lanesRoot,
    ...(overrides.laneWritableRoots === undefined
      ? {}
      : { laneWritableRoots: overrides.laneWritableRoots }),
    gitDirs: overrides.gitDirs ?? ((path) => git.gitDirs(path)),
    // Hermetic: the machine's own install prefixes add no deny.
    systemPrefixes: [],
    runtime: FAKE_SRT,
    worktreeRoot: join(dataDir, 'worktrees'),
  });
}

function input(overrides: Partial<LaneSessionInput> = {}): LaneSessionInput {
  return {
    project: {
      id: projectId,
      repoPath: repo.path,
      sandboxLoopback: false,
      gateCommand: 'make gate',
    },
    env: { PATH: '/usr/bin:/bin', HOME: home, ANTHROPIC_API_KEY: 'sk-test' },
    rules: [],
    provider: Provider.Claude,
    resumeProviderSessionId: null,
    configDir: join(home, '.claude'),
    checkouts: [repo.path],
    mcpServers: {},
    ...overrides,
  };
}

/** What the session left in the temp root and the files root. */
const left = (): string[] => [...readdirSync(tmpRoot), ...readdirSync(filesRoot)];

/**
 * A toolchain secret no grant reaches stays closed: the profile spends no `denyRead` entry on it,
 * since the `/` deny closes it (`test/gate-toolchains.seatbelt.test.ts` holds that in the kernel), and
 * Claude Code's file tools still protect it.
 */
function expectToolchainSecretClosed(session: LaneSession, secret: string): void {
  const { allowRead, denyRead } = session.spec.settings.filesystem;
  expect(allowRead.some((grant) => isEqualOrUnder(secret, grant))).toBe(false);
  expect(denyRead).not.toContain(secret);
  expect(readAccess(secret, session.fileAccess).access).toBe('protected');
}

const writeIn = (base: string, rel: string, text = 'x'): string => {
  const path = join(base, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
};

beforeEach(() => {
  // A short root: the lane temp directory's whole path must fit the sandbox's limit.
  root = realpathSync(mkdtempSync('/tmp/sbl-'));
  home = join(root, 'home');
  dataDir = join(home, 'Library', 'Application Support', '10db');
  tmpRoot = join(root, 't');
  // Where the daemon keeps it: under the home, beside its protected reads and in none of them.
  filesRoot = sandboxFilesRoot(home);
  lanesRoot = codexLaneTempRoot(home);
  mkdirSync(home);
  mkdirSync(tmpRoot);
  mkdirSync(filesRoot, { recursive: true });
  repo = createTempRepo();
  checkout = realpathSync(repo.path);
});

afterEach(() => {
  repo.cleanup();
  rmSync(root, { recursive: true, force: true });
});

// Their root is a short path under the shared `/tmp`, so a temp dir made in it fits Claude Code's
// 44-byte limit, and no sandbox can write `/tmp`.
describe.skipIf(SANDBOXED)('createLaneSandbox', () => {
  it('denies every .env file in the checkout by exact path, skipping node_modules and .git', async () => {
    const env = writeIn(checkout, '.env');
    const local = writeIn(checkout, 'apps/x/.env.local');
    writeIn(checkout, 'node_modules/.env');
    writeIn(checkout, 'node_modules/pkg/.env.production');
    writeIn(checkout, '.git/.env');
    const session = await sandbox().forSession(input());
    try {
      const { denyRead } = session.spec.settings.filesystem;
      expect(denyRead).toEqual(expect.arrayContaining([env, local]));
      expect(denyRead.filter((path) => path.includes('.env'))).toEqual([env, local]);
      expect(session.spec.disallowedTools).toEqual(
        expect.arrayContaining([`Read(/${env})`, `Read(/${local})`]),
      );
      expect(session.spec.disallowedTools.filter((rule) => rule.includes('.env'))).toHaveLength(2);
    } finally {
      await session.dispose();
    }
  });

  // Claude Code's deny rule is what its Grep honours, so a person in the session changes nothing in
  // the rules: an allowed Read is served from a copy in the session's own reads folder instead.
  it('.env files in a session a person is in stay denied to every file tool and the kernel', async () => {
    const env = writeIn(checkout, '.env');
    const session = await sandbox().forSession(input({ attended: true }));
    const reads = session.secretReadsDir;
    try {
      expect(session.spec.settings.filesystem.denyRead).toContain(env);
      expect(session.spec.disallowedTools).toContain(`Read(/${env})`);
      expect(session.spec.askRules.filter((rule) => rule.includes('.env'))).toEqual([]);
      expect(session.fileAccess.secretsOnCard).toEqual([env]);
      expect(session.fileAccess.secretFiles).toContain(env);
      // Its own folder in the files root, which the kernel and the file-access judge close.
      expect(reads).not.toBeNull();
      expect(dirname(reads ?? '')).toBe(filesRoot);
      expect(existsSync(reads ?? '')).toBe(true);
    } finally {
      await session.dispose();
    }
    expect(existsSync(reads ?? '')).toBe(false);
  });

  it("writes only the lane's own temp dir, never a shared cache or pnpm's shared lock directory", async () => {
    const session = await sandbox().forSession(input());
    try {
      expect(session.spec.settings.filesystem.allowWrite).toEqual([session.tmpDir]);
      expect(session.spec.settings.filesystem.allowWrite.join('\n')).not.toContain(
        'pnpm-store-operation-locks',
      );
    } finally {
      await session.dispose();
    }
  });

  it.each([
    ['off', false, undefined],
    ['on', true, true],
  ])("opens localhost when the project's switch is %s", async (_name, sandboxLoopback, binding) => {
    const session = await sandbox().forSession(
      input({
        project: {
          id: projectId,
          repoPath: repo.path,
          sandboxLoopback,
          sandboxDocker: false,
          gateCommand: 'make gate',
        },
      }),
    );
    try {
      expect(session.spec.settings.network.allowLocalBinding).toBe(binding);
    } finally {
      await session.dispose();
    }
  });

  it("opens the Docker socket and passes the names that find the engine only when the project's switch is on", async () => {
    const withDocker = (sandboxDocker: boolean): LaneSessionInput =>
      input({
        project: {
          id: projectId,
          repoPath: repo.path,
          sandboxLoopback: false,
          sandboxDocker,
          gateCommand: 'make gate',
        },
        env: {
          PATH: '/usr/bin:/bin',
          HOME: home,
          DOCKER_HOST: 'unix:///var/run/docker.sock',
          COMPOSE_PROJECT_NAME: 'amps',
        },
      });
    const on = await sandbox().forSession(withDocker(true));
    const off = await sandbox().forSession(withDocker(false));
    try {
      expect(on.spec.settings.network.allowUnixSockets).toEqual(
        expect.arrayContaining([on.tmpDir, '/var/run/docker.sock']),
      );
      expect(on.spec.settings.filesystem.allowRead).toContain(join(home, '.docker', 'cli-plugins'));
      // Codex's lane permissions are built from this same list.
      expect(on.spec.settings.filesystem.allowWrite).toContain(join(home, '.docker', 'buildx'));
      expect(off.spec.settings.filesystem.allowWrite).not.toContain(
        join(home, '.docker', 'buildx'),
      );
      expect(on.spec.shellEnv['DOCKER_HOST']).toBe('unix:///var/run/docker.sock');
      expect(on.spec.shellEnv['COMPOSE_PROJECT_NAME']).toBe('amps');
      expect(on.spec.settings.credentials.envVars.map((v) => v.name)).not.toContain('DOCKER_HOST');

      expect(off.spec.settings.network.allowUnixSockets).toEqual([off.tmpDir]);
      expect(off.spec.shellEnv['DOCKER_HOST']).toBeUndefined();
      expect(off.spec.settings.credentials.envVars.map((v) => v.name)).toContain('DOCKER_HOST');
    } finally {
      await on.dispose();
      await off.dispose();
    }
  });

  // Value: protects a read-only Plan session from the engine socket; fails_when Docker opens on the
  // project switch alone (a container can then write the checkout or mount any host folder from a
  // session that changes nothing); why_new: the switch row above covered only write lanes;
  // no_claim: how Claude Code itself enforces the read-only checkout.
  it("gives a read-only session no Docker socket and no Docker names, with the project's switch on", async () => {
    const session = await sandbox().forSession(
      input({
        readOnly: true,
        project: {
          id: projectId,
          repoPath: repo.path,
          sandboxLoopback: false,
          sandboxDocker: true,
          gateCommand: 'make gate',
        },
        env: {
          PATH: '/usr/bin:/bin',
          HOME: home,
          DOCKER_HOST: 'unix:///var/run/docker.sock',
          COMPOSE_PROJECT_NAME: 'amps',
        },
      }),
    );
    try {
      expect(session.spec.settings.network.allowUnixSockets).toEqual([session.tmpDir]);
      expect(session.spec.settings.filesystem.allowRead).not.toContain(
        join(home, '.docker', 'cli-plugins'),
      );
      expect(session.spec.settings.filesystem.allowWrite).not.toContain(
        join(home, '.docker', 'buildx'),
      );
      expect(session.spec.shellEnv['DOCKER_HOST']).toBeUndefined();
      expect(session.spec.shellEnv['COMPOSE_PROJECT_NAME']).toBeUndefined();
    } finally {
      await session.dispose();
    }
  });

  // Value: protects the project's dev containers from a stray `docker compose exec` a lane session
  // started and left writing into the checkout; fails_when the session's shell runs the real docker
  // unmarked, or its end signals nothing in the container; why_new: killing the exec client leaves
  // the exec running in the engine (escaped bug: a write into the builder's folder after the lane
  // ended); no_claim: that a real engine finds and stops the process, which the sweep's own test holds.
  it("marks the `docker compose exec` its shell runs and stops that exec in the container when the session ends, for Claude's shell and Codex's alike", async () => {
    const real = join(root, 'real-docker');
    mkdirSync(real);
    writeFileSync(join(real, 'docker'), '#!/bin/sh\nprintf "%s\\n" "$@"\n');
    chmodSync(join(real, 'docker'), 0o755);
    const swept: string[][] = [];
    const container = {
      id: 'c1',
      names: ['/amps-backend-1'],
      image: 'amps',
      binds: [],
      composeDir: null,
      composeProject: null,
      socket: '/var/run/docker.sock',
    };
    const containerWork: LaneSandboxDeps['containerWork'] = () => ({
      list: () => Promise.resolve({ containers: [container], failed: [] }),
      marks: () => Promise.resolve({ env: [], execIds: ['e1'] }),
      stop: () => Promise.resolve(),
      run: (_container, argv) => {
        swept.push([...argv]);
        return Promise.resolve('');
      },
    });
    const session = await sandbox({ containerWork }).forSession(
      input({
        project: {
          id: projectId,
          repoPath: repo.path,
          sandboxLoopback: false,
          sandboxDocker: true,
          gateCommand: 'make gate',
        },
        env: { PATH: `${real}:/usr/bin:/bin`, HOME: home },
      }),
    );
    try {
      // A session that starts nothing in a container costs the engine no call.
      await session.endProcesses();
      expect(swept).toEqual([]);

      const envFile = session.spec.env['CLAUDE_ENV_FILE'] ?? '';
      const shellPath = session.spec.shellEnv['PATH'] ?? '';
      expect(readFileSync(envFile, 'utf8')).toContain(`export PATH='${shellPath}'`);
      expect(session.spec.env['PATH']).toBeUndefined();
      expect(session.commandEnv).not.toHaveProperty('PATH');
      const out = execFileSync('docker', ['compose', 'exec', 'backend', 'ls'], {
        env: { PATH: shellPath },
        encoding: 'utf8',
      });
      expect(out.split('\n')).toEqual([
        'compose',
        'exec',
        '-e',
        expect.stringMatching(/^TENDB_GATE_RUN=[0-9a-f-]{36}$/),
        'backend',
        'ls',
        '',
      ]);
      const mark = out.split('\n')[3] ?? '';

      await session.endProcesses();
      expect(swept.map((argv) => argv.at(-1))).toEqual([mark]);
    } finally {
      await session.dispose();
    }
  });

  it("makes the project's stored hosts its allowed domains, and its stored read paths readable", async () => {
    const shared = join(root, 'shared');
    mkdirSync(shared);
    const session = await sandbox().forSession(
      input({
        rules: [
          { toolName: 'SandboxNetworkAccess', pattern: 'registry.npmjs.org' },
          { toolName: 'SandboxNetworkAccess', pattern: 'github.com' },
          { toolName: 'Read', pattern: shared },
          // Over every sandbox's files: it opens none of them, so it is left out of the profile.
          { toolName: 'Read', pattern: join(home, '.10db') },
          { toolName: 'Bash', pattern: 'pnpm test' },
          { toolName: 'Read', pattern: null },
        ],
      }),
    );
    const other = await sandbox().forSession(input());
    try {
      expect(session.spec.settings.network.allowedDomains).toEqual([
        'registry.npmjs.org',
        'github.com',
      ]);
      const { allowRead } = session.spec.settings.filesystem;
      expect(allowRead).toContain(shared);
      expect(allowRead).not.toContain(join(home, '.10db'));
      // Another lane's env file, holding its variables, and its temp dir stay closed; its own open.
      for (const closed of [other.spec.env['CLAUDE_ENV_FILE'] ?? '', other.tmpDir])
        expect(
          allowRead.filter((open) => isEqualOrUnder(closed, open)),
          closed,
        ).toEqual([]);
      expect(allowRead).toEqual(
        expect.arrayContaining([session.tmpDir, session.spec.env['CLAUDE_ENV_FILE'] ?? '']),
      );
      expect(session.fileAccess.readList).toEqual([shared, join(home, '.10db')]);
    } finally {
      await session.dispose();
      await other.dispose();
    }
  });

  it('logs each read-list entry it leaves out over a sandbox root, once per session, naming it', async () => {
    const shared = join(root, 'shared');
    mkdirSync(shared);
    const warned: { fields: object; message: string }[] = [];
    const log = {
      warn: (fields: object, message: string) => {
        warned.push({ fields, message });
      },
    };
    const lanes = sandbox({ log });
    const rules = [
      { toolName: 'Read', pattern: shared },
      { toolName: 'Read', pattern: join(home, '.10db') },
      { toolName: 'Read', pattern: home },
    ];
    const session = await lanes.forSession(
      input({
        rules,
        // A server's profile leaves the same entries out, and says nothing more.
        mcpServers: { probe: { command: '/usr/bin/true', args: [], env: {}, hosts: [] } },
      }),
    );
    try {
      expect(session.spec.settings.filesystem.allowRead).not.toContain(home);
      const dropped = warned.filter((w) => w.message.includes('read list'));
      expect(dropped.map((w) => w.fields)).toEqual([
        { projectId, entry: join(home, '.10db') },
        { projectId, entry: home },
      ]);
    } finally {
      await session.dispose();
    }
    // The next session says it again.
    const next = await lanes.forSession(input({ rules }));
    await next.dispose();
    expect(warned.filter((w) => w.message.includes('read list'))).toHaveLength(4);
  });

  it('leaves out a stored rule the sandbox could not parse, instead of refusing the lane', async () => {
    const session = await sandbox().forSession(
      input({
        rules: [
          { toolName: 'SandboxNetworkAccess', pattern: 'example.com:8443' },
          // The broker matches these hosts itself; the profile can't list them.
          { toolName: 'SandboxNetworkAccess', pattern: 'my_service' },
          { toolName: 'SandboxNetworkAccess', pattern: 'fe80::1' },
          { toolName: 'Read', pattern: '/opt/data/*' },
          { toolName: 'Read', pattern: 'relative/path' },
        ],
      }),
    );
    try {
      expect(session.spec.settings.network.allowedDomains).toEqual([]);
      expect(session.fileAccess.readList).toEqual([]);
    } finally {
      await session.dispose();
    }
  });

  it("opens a linked worktree's common dir for reading only, and makes its gitfile and both git dirs read-only", async () => {
    const outside = tempDir('lane-worktree');
    try {
      const worktree = join(outside.path, 'wt');
      execFileSync('git', ['-C', checkout, 'worktree', 'add', '-q', '-b', 'wt', worktree], {
        env: isolatedGitEnv(),
        stdio: 'pipe',
      });
      const commonDir = join(checkout, '.git');
      const session = await sandbox().forSession(
        input({
          project: {
            id: projectId,
            repoPath: worktree,
            sandboxLoopback: false,
            gateCommand: 'make gate',
          },
        }),
      );
      try {
        const { allowRead, allowWrite, denyWrite } = session.spec.settings.filesystem;
        expect(allowRead).toContain(commonDir);
        // The daemon's unsandboxed git follows `commondir`, `gitdir` and `config.worktree` there.
        expect(allowWrite.filter((path) => isEqualOrUnder(path, commonDir))).toEqual([]);
        // Only the daemon writes git state: the worktree's own git dir (HEAD, index, refs), which
        // Claude Code would otherwise open for writing, and the common dir are both denied.
        // The gitfile too: the daemon's git follows it until the checkout is pinned.
        expect(denyWrite).toEqual([
          join(realpathSync(worktree), '.git'),
          // The main checkout is another registered project here, read-only as a whole, which
          // closes its common dir and this worktree's git dir under it.
          checkout,
          pinnedToolsRoot(dataDir),
        ]);
      } finally {
        await session.dispose();
      }
    } finally {
      outside.cleanup();
    }
  });

  it("denies a worktree batch's lane the main checkout, a sibling worktree, its git dir, its gitfile and the common dir, and reads the common dir", async () => {
    const outside = tempDir('lane-worktrees');
    try {
      const add = (name: string) => {
        const path = join(outside.path, name);
        execFileSync('git', ['-C', checkout, 'worktree', 'add', '-q', '-b', name, path], {
          env: isolatedGitEnv(),
          stdio: 'pipe',
        });
        return realpathSync(path);
      };
      const wtA = add('a');
      const wtB = add('b');
      const commonDir = join(checkout, '.git');
      const session = await sandbox().forSession(
        input({
          project: projectAtCheckout(input().project, wtA),
          checkouts: [checkout, wtA, wtB],
        }),
      );
      try {
        const { allowRead, allowWrite, denyWrite } = session.spec.settings.filesystem;
        expect(denyWrite).toEqual(expect.arrayContaining([checkout, wtB, join(wtA, '.git')]));
        // The main checkout is denied whole, which closes its common dir and worktree git dirs.
        // The checkout itself is writable through the session's cwd, not an allowWrite entry.
        expect(denyWrite).not.toContain(wtA);
        expect(allowWrite).not.toContain(checkout);
        expect(allowWrite).not.toContain(wtB);
        expect(allowRead).toContain(commonDir);
      } finally {
        await session.dispose();
      }
    } finally {
      outside.cleanup();
    }
  });

  it('opens no git dir beyond the checkout for an ordinary repository, makes its own read-only, and gives the shell no agent socket or helper', async () => {
    const session = await sandbox().forSession(
      input({
        env: {
          PATH: '/usr/bin:/bin',
          HOME: home,
          SSH_AUTH_SOCK: '/tmp/ssh-agent.sock',
          GIT_ASKPASS: '/usr/bin/true',
          GH_TOKEN: 'secret-token',
        },
      }),
    );
    try {
      expect(session.spec.shellEnv['SSH_AUTH_SOCK']).toBeUndefined();
      expect(session.spec.shellEnv['GH_TOKEN']).toBeUndefined();
      expect(session.spec.settings.network.allowUnixSockets).toEqual([session.tmpDir]);
      const { allowRead, allowWrite, denyWrite } = session.spec.settings.filesystem;
      expect(allowRead.filter((path) => path.includes('.git'))).toEqual([]);
      expect(allowWrite.filter((path) => path.includes('.git'))).toEqual([]);
      // The checkout is writable to Claude Code's sandbox; its git dir is not, nor are the pinned
      // agent copies, even where a checkout holds the data dir they live in.
      expect(denyWrite).toEqual([join(checkout, '.git'), pinnedToolsRoot(dataDir)]);
      expect(allowWrite).toContain(session.tmpDir);
    } finally {
      await session.dispose();
    }
  });

  it('keeps the pinned agent copies read-only to a lane whose checkout holds the data dir', async () => {
    const nestedData = join(checkout, 'data');
    mkdirSync(join(nestedData, 'tools'), { recursive: true });
    const session = await createLaneSandbox({
      home,
      dataDir: nestedData,
      loginConfigDir: null,
      tmpRoot,
      filesRoot,
      codexLaneTempRoot: lanesRoot,
      gitDirs: (path) => git.gitDirs(path),
      systemPrefixes: [],
      runtime: FAKE_SRT,
      worktreeRoot: join(nestedData, 'worktrees'),
    }).forSession(input());
    try {
      const { denyWrite } = session.spec.settings.filesystem;
      // Claude Code opens the checkout for writing, and the folder lies inside it: the deny keeps it shut.
      expect(denyWrite).toContain(join(realpathSync(nestedData), 'tools'));
    } finally {
      await session.dispose();
    }
  });

  it('makes the whole checkout read-only for a read-only session, and writes only its temp dir', async () => {
    const session = await sandbox().forSession(input({ readOnly: true }));
    try {
      const { allowWrite, denyWrite } = session.spec.settings.filesystem;
      // Claude Code opens the session's directory for writing itself; the deny keeps it shut.
      expect(denyWrite).toEqual([checkout, join(checkout, '.git'), pinnedToolsRoot(dataDir)]);
      expect(allowWrite).toEqual([session.tmpDir]);
    } finally {
      await session.dispose();
    }
  });

  it('roots a read-only session at a folder of its own that is not a repository, and refuses one that writes', async () => {
    // A second opinion's context folder, under the data dir as the daemon keeps it.
    const folder = join(dataDir, 'second-opinions', 'opinion');
    mkdirSync(folder, { recursive: true });
    writeIn(folder, 'brief.md');
    const own = (extra: Partial<LaneSessionInput>): LaneSessionInput =>
      input({
        project: {
          id: projectId,
          repoPath: folder,
          sandboxLoopback: false,
          gateCommand: 'make gate',
        },
        repository: false,
        planFiles: folder,
        ...extra,
      });
    const session = await sandbox().forSession(own({ readOnly: true }));
    try {
      const { allowRead, allowWrite, denyWrite } = session.spec.settings.filesystem;
      expect(denyWrite).toContain(realpathSync(folder));
      expect(allowRead).toContain(folder);
      expect(allowWrite).toEqual([session.tmpDir]);
    } finally {
      await session.dispose();
    }
    await expect(sandbox().forSession(own({}))).rejects.toThrow(SandboxProfileError);
    expect(left()).toEqual([]);
  });

  it("makes every registered checkout's git state read-only, a project nested in this one included", async () => {
    // Project B sits inside this checkout, so this lane could otherwise write B's .git; project C is
    // elsewhere, with its git dir apart from its checkout.
    const nested = join(checkout, 'nested');
    execFileSync('git', ['init', '-q', '-b', 'main', nested], {
      env: isolatedGitEnv(),
      stdio: 'pipe',
    });
    const elsewhere = tempDir('lane-other-project');
    try {
      const other = join(elsewhere.path, 'c');
      const otherGit = join(elsewhere.path, 'c-git');
      execFileSync('git', ['init', '-q', '-b', 'main', `--separate-git-dir=${otherGit}`, other], {
        env: isolatedGitEnv(),
        stdio: 'pipe',
      });
      const session = await sandbox().forSession(input({ checkouts: [repo.path, nested, other] }));
      try {
        expect(session.spec.settings.filesystem.denyWrite).toEqual([
          join(checkout, '.git'),
          join(checkout, 'nested', '.git'),
          // Another project is read-only as a whole, which closes its gitfile; its separate git dir
          // lies outside it.
          realpathSync(otherGit),
          join(checkout, 'nested'),
          realpathSync(other),
          pinnedToolsRoot(dataDir),
        ]);
      } finally {
        await session.dispose();
      }
    } finally {
      elsewhere.cleanup();
    }
  });

  it('leaves a project nested in another writable to its own lanes', async () => {
    const nested = join(checkout, 'nested');
    execFileSync('git', ['init', '-q', '-b', 'main', nested], {
      env: isolatedGitEnv(),
      stdio: 'pipe',
    });
    const session = await sandbox().forSession(
      input({ project: { ...input().project, repoPath: nested }, checkouts: [repo.path, nested] }),
    );
    try {
      const { denyWrite } = session.spec.settings.filesystem;
      expect(denyWrite).toContain(join(checkout, '.git'));
      expect(denyWrite).not.toContain(checkout);
    } finally {
      await session.dispose();
    }
  });

  it('makes the .git gitfile read-only when the git dir it names sits inside the checkout', async () => {
    const separate = tempDir('lane-separate');
    try {
      const work = join(separate.path, 'work');
      execFileSync(
        'git',
        ['init', '-q', '-b', 'main', `--separate-git-dir=${join(work, 'inner-git')}`, work],
        {
          env: isolatedGitEnv(),
          stdio: 'pipe',
        },
      );
      const real = realpathSync(work);
      // The daemon's git refuses to pin such a checkout; the profile still denies its git dir, as it
      // would for one pinned before the rule.
      const inner = join(real, 'inner-git');
      const session = await sandbox({
        gitDirs: () => Promise.resolve({ gitDir: inner, commonDir: inner }),
      }).forSession(
        input({
          project: {
            id: projectId,
            repoPath: work,
            sandboxLoopback: false,
            gateCommand: 'make gate',
          },
          checkouts: [work],
        }),
      );
      try {
        expect(session.spec.settings.filesystem.denyWrite).toEqual([
          join(real, '.git'),
          join(real, 'inner-git'),
          pinnedToolsRoot(dataDir),
        ]);
      } finally {
        await session.dispose();
      }
    } finally {
      separate.cleanup();
    }
  });

  it('builds the profile from the real path of a checkout opened through a link', async () => {
    const link = join(root, 'link');
    symlinkSync(checkout, link);
    const env = writeIn(checkout, '.env');
    const session = await sandbox().forSession(
      input({
        project: {
          id: projectId,
          repoPath: link,
          sandboxLoopback: false,
          gateCommand: 'make gate',
        },
      }),
    );
    try {
      expect(session.spec.settings.filesystem.allowRead).toContain(checkout);
      expect(session.spec.checkout).toBe(checkout);
      expect(session.spec.settings.filesystem.denyRead).toContain(env);
      expect(session.spec.askRules).toContain(`Edit(/${join(checkout, '.vscode')}/**)`);
    } finally {
      await session.dispose();
    }
  });

  it('gives the session its own temp dir, package caches and an empty global git config', async () => {
    const session = await sandbox().forSession(input());
    try {
      // Package caches can hold code a later install runs, so each lane has its own, removed with it.
      const cache = join(session.tmpDir, 'cache');
      expect(existsSync(session.tmpDir)).toBe(true);
      expect(dirname(session.tmpDir)).toBe(tmpRoot);
      // Claude Code and the git it runs itself, outside the sandbox, get no variable that names a
      // path the lane can write: the sandboxed shell sets those from the env file.
      expect(session.spec.env).toEqual({
        pnpm_config_manage_package_manager_versions: 'false',
        pnpm_config_verify_deps_before_run: 'false',
        MISE_LOG_LEVEL: 'error',
        CLAUDE_CODE_TMPDIR: session.tmpDir,
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_OPTIONAL_LOCKS: '0',
        TENDB_SANDBOX: '1',
        TENDB_PLACE: 'folder',
        CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: '1',
        CLAUDE_ENV_FILE: join(
          filesRoot,
          readdirSync(filesRoot).find((name) => name.startsWith('10db-env-')) ?? '',
        ),
      });
      expect(session.commandEnv).toEqual({
        npm_config_cache: join(cache, 'npm'),
        npm_config_devdir: join(cache, 'node-gyp'),
        COREPACK_HOME: join(cache, 'corepack'),
        pnpm_config_store_dir: join(cache, 'pnpm-store'),
        pnpm_config_state_dir: join(cache, 'pnpm-state'),
        pnpm_config_cache_dir: join(cache, 'pnpm-cache'),
        pnpm_config_manage_package_manager_versions: 'false',
        pnpm_config_verify_deps_before_run: 'false',
        CARGO_HOME: join(cache, 'cargo'),
        UV_CACHE_DIR: join(cache, 'uv'),
        UV_TOOL_DIR: join(cache, 'uv-tools'),
        UV_PYTHON_INSTALL_DIR: join(cache, 'uv-python'),
        MISE_CONFIG_DIR: join(session.tmpDir, 'mise'),
        MISE_GLOBAL_CONFIG_FILE: join(session.tmpDir, 'mise', 'config.toml'),
        MISE_SYSTEM_DIR: join(session.tmpDir, 'mise'),
        MISE_SYSTEM_CONFIG_FILE: join(session.tmpDir, 'mise', 'system.toml'),
        MISE_LOG_LEVEL: 'error',
        xcrun_db: join(session.tmpDir, 'xcrun_db'),
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_OPTIONAL_LOCKS: '0',
        XDG_CONFIG_HOME: join(session.tmpDir, 'config'),
        TENDB_SANDBOX: '1',
        TENDB_PLACE: 'folder',
      });
      expect(session.spec.settings.filesystem.allowWrite).toEqual([session.tmpDir]);
      // An agent that starts commands from nothing gets the whole environment: the allowlisted
      // names of the session env, the temp dir, and everything the sandbox sets.
      expect(session.spec.shellEnv).toMatchObject(session.commandEnv);
      expect(session.spec.shellEnv).toMatchObject({
        PATH: '/usr/bin:/bin',
        HOME: home,
        TMPDIR: session.tmpDir,
      });
      expect(session.spec.shellEnv).toHaveProperty('GIT_CONFIG_GLOBAL', '/dev/null');
      expect(session.spec.shellEnv).not.toHaveProperty('ANTHROPIC_API_KEY');
      expect(session.spec.shellEnv).not.toHaveProperty('CLAUDE_ENV_FILE');
      expect(session.commandEnv).not.toHaveProperty('PATH');
      expect(session.commandEnv).not.toHaveProperty('TMPDIR');
    } finally {
      await session.dispose();
    }
    expect(existsSync(join(session.tmpDir, 'cache'))).toBe(false);
  });

  it("puts the journal's copy id and name in every command of a resumed session and gate, and no other", async () => {
    const copyId = CopyId.parse('0123456789ab');
    const other = 'ffffffffffff';
    const name = CopyName.parse('amps-10db-e2e-repair-0123');
    const otherName = 'amps-10db-another-task-ffff';
    const copyName = (id: CopyId) => (id === copyId ? name : null);
    const ambient = { TENDB_COPY_ID: other, TENDB_COPY_NAME: otherName };
    const gates = createGateSandbox({
      copyName,
      home,
      dataDir,
      loginConfigDir: null,
      tmpRoot,
      filesRoot,
      codexLaneTempRoot: lanesRoot,
      pnpmLockDir: join(root, 'pnpm-locks'),
      gitDirs: (path) => git.gitDirs(path),
      systemPrefixes: [],
      runtime: FAKE_SRT,
      log: { warn: () => undefined },
    });
    const session = await sandbox({ copyName }).forSession(
      input({
        copyId,
        resumeProviderSessionId: 'resumed',
        env: { PATH: '/usr/bin:/bin', HOME: home, ...ambient },
        mcpServers: {
          probe: { command: '/usr/bin/true', args: [], env: ambient, hosts: [] },
        },
      }),
    );
    const gate = await gates.forRun({
      project: { repoPath: repo.path, sandboxLoopback: false },
      env: { PATH: '/usr/bin:/bin', HOME: home },
      rules: [],
      checkouts: [repo.path],
      command: 'true',
      copyId,
    });
    const bare = await gates.forRun({
      project: { repoPath: repo.path, sandboxLoopback: false },
      env: { PATH: '/usr/bin:/bin', HOME: home, ...ambient },
      rules: [],
      checkouts: [repo.path],
      command: 'true',
      copyId: null,
    });
    try {
      const exported = [`export TENDB_COPY_ID='${copyId}'`, `export TENDB_COPY_NAME='${name}'`];
      const sessionEnv = readFileSync(session.spec.env['CLAUDE_ENV_FILE'] ?? '', 'utf8');
      for (const line of exported) expect(sessionEnv).toContain(line);
      expect(session.spec.shellEnv).toMatchObject({
        TENDB_COPY_ID: copyId,
        TENDB_COPY_NAME: name,
      });
      const inner = session.mcpServers['probe']?.launch().args.at(-1) ?? '';
      const serverEnvFile = /'\. "\$0" && exec "\$@"' '([^']+)'/.exec(inner)?.[1] ?? '';
      const serverEnv = readFileSync(serverEnvFile, 'utf8');
      for (const line of exported) expect(serverEnv).toContain(line);
      expect(serverEnv).not.toContain(other);
      expect(serverEnv).not.toContain(otherName);
      expect(gate.commandEnv).toMatchObject({ TENDB_COPY_ID: copyId, TENDB_COPY_NAME: name });
      expect(bare.commandEnv).not.toHaveProperty('TENDB_COPY_ID');
      expect(bare.commandEnv).not.toHaveProperty('TENDB_COPY_NAME');
      const hidden = session.spec.settings.credentials.envVars.map((entry) => entry.name);
      expect(hidden).not.toContain('TENDB_COPY_ID');
      expect(hidden).not.toContain('TENDB_COPY_NAME');
    } finally {
      await session.dispose();
      await gate.dispose();
      await bare.dispose();
    }
  });

  it("gives the lane its own global mise config, holding only the builder's tool versions", async () => {
    writeIn(
      home,
      '.config/mise/config.toml',
      '[tools]\nnode = "26.12.0"\n[env]\nNPM_TOKEN = "secret"\n',
    );
    writeIn(home, '.config/mise/age.txt', 'AGE-SECRET-KEY');
    const session = await sandbox().forSession(input());
    try {
      const config = readFileSync(join(session.tmpDir, 'mise', 'config.toml'), 'utf8');
      expect(config).toContain('node = "26.12.0"');
      expect(config).not.toContain('secret');
      const { allowRead } = session.spec.settings.filesystem;
      expect(allowRead.filter((path) => path.startsWith(join(home, '.config')))).toEqual([]);
      expectToolchainSecretClosed(session, join(home, '.config/mise/age.txt'));
    } finally {
      await session.dispose();
    }
  });

  it("lets the lane list mise's installs, opening no version whole, and keeps mise's age key and its data dir closed", async () => {
    const mise = join(home, '.local', 'share', 'mise');
    const version = join(mise, 'installs', 'node', '26.12.0');
    writeIn(version, 'bin/node');
    writeIn(version, 'etc/npmrc');
    writeIn(mise, 'downloads/x');
    writeIn(home, '.config/mise/age.txt');
    const session = await sandbox().forSession(input());
    try {
      const { allowRead, allowWrite } = session.spec.settings.filesystem;
      expect(allowRead).toEqual(
        expect.arrayContaining([
          listingGrant(join(mise, 'installs')),
          childListingGrant(join(mise, 'installs')),
          `${join(mise, 'installs')}/*/*/[b]**`,
        ]),
      );
      for (const open of [join(mise, 'installs'), join(mise, 'installs', 'node'), version, mise])
        expect(allowRead).not.toContain(open);
      expect(allowRead.filter((path) => path.startsWith(join(mise, 'downloads')))).toEqual([]);
      expect(allowRead.filter((path) => path.startsWith(join(version, 'etc')))).toEqual([]);
      for (const secret of [join(version, 'etc/npmrc'), join(home, '.config/mise/age.txt')])
        expectToolchainSecretClosed(session, secret);
      expect(allowWrite).toEqual([session.tmpDir]);
    } finally {
      await session.dispose();
    }
  });

  it("keeps mise's system config from lanes: its dir is denied and mise looks in the lane's own", async () => {
    const session = await sandbox().forSession(input());
    try {
      const { denyRead } = session.spec.settings.filesystem;
      expect(denyRead).toEqual(expect.arrayContaining(['/etc/mise', '/private/etc/mise']));
      expect(readAccess('/etc/mise/config.toml', session.fileAccess).access).toBe('protected');
      expect(existsSync(join(session.tmpDir, 'mise', 'system.toml'))).toBe(false);
    } finally {
      await session.dispose();
    }
  });

  it("drops a PATH entry inside any project's checkout, so a lane can't change another's profile", async () => {
    const other = join(home, 'other-repo');
    const bin = join(other, 'node_modules', '.bin');
    writeIn(bin, 'tool');
    const env = { PATH: `${bin}:/usr/bin`, HOME: home };
    const trusted = await sandbox().forSession(input({ env, checkouts: [repo.path] }));
    const untrusted = await sandbox().forSession(input({ env, checkouts: [repo.path, other] }));
    // Another place lanes write, as a ChatGPT lane writes its temp root and the system temp dir.
    const laneWritten = await sandbox({ laneWritableRoots: [other] }).forSession(
      input({ env, checkouts: [repo.path] }),
    );
    try {
      expect(trusted.spec.settings.filesystem.allowRead).toContain(join(bin, 'tool'));
      expect(untrusted.spec.settings.filesystem.allowRead).not.toContain(join(bin, 'tool'));
      expect(laneWritten.spec.settings.filesystem.allowRead).not.toContain(join(bin, 'tool'));
    } finally {
      await trusted.dispose();
      await untrusted.dispose();
      await laneWritten.dispose();
    }
  });

  it('gives two sessions of one project two caches, so nothing one writes reaches the other', async () => {
    const first = await sandbox().forSession(input());
    const second = await sandbox().forSession(input());
    try {
      expect(first.commandEnv['CARGO_HOME']).not.toBe(second.commandEnv['CARGO_HOME']);
      expect(first.commandEnv['npm_config_cache']).not.toBe(second.commandEnv['npm_config_cache']);
      expect(first.commandEnv['pnpm_config_store_dir']).not.toBe(
        second.commandEnv['pnpm_config_store_dir'],
      );
    } finally {
      await first.dispose();
      await second.dispose();
    }
  });

  it("denies the commands every name the session's env carries that is off the allowlist", async () => {
    const session = await sandbox().forSession(input());
    try {
      const denied = session.spec.settings.credentials.envVars.map((entry) => entry.name);
      expect(denied).toContain('ANTHROPIC_API_KEY');
      expect(denied).toContain('CLAUDE_CODE_SUBPROCESS_ENV_SCRUB');
      expect(denied).not.toContain('PATH');
      expect(denied).not.toContain('CLAUDE_CODE_TMPDIR');
      expect(denied).not.toContain('GIT_CONFIG_GLOBAL');
    } finally {
      await session.dispose();
    }
  });

  it('forbids the tools that start worktrees, schedules and remote triggers outside the lane', async () => {
    const session = await sandbox().forSession(input());
    try {
      expect(session.spec.disallowedTools).toEqual(
        expect.arrayContaining(['EnterWorktree', 'CronCreate', 'ScheduleWakeup', 'RemoteTrigger']),
      );
    } finally {
      await session.dispose();
    }
  });

  it('gives a lane command none of an account credential, though the session env holds them all', async () => {
    const names = [...SECRET_VARIABLES, 'AWS_ACCESS_KEY_ID', 'AWS_PROFILE', 'ANTHROPIC_BASE_URL'];
    const session = await sandbox().forSession(
      input({
        env: {
          PATH: '/usr/bin:/bin',
          HOME: home,
          ...Object.fromEntries(names.map((name) => [name, `secret-${name}`])),
        },
      }),
    );
    try {
      const denied = new Set(session.spec.settings.credentials.envVars.map((entry) => entry.name));
      for (const name of names) {
        expect(denied.has(name), `${name} is denied to Bash`).toBe(true);
        expect(session.commandEnv).not.toHaveProperty(name);
        expect(readFileSync(session.spec.env['CLAUDE_ENV_FILE'] ?? '', 'utf8')).not.toContain(
          `secret-${name}`,
        );
      }
    } finally {
      await session.dispose();
    }
  });

  // T4 call 6: a lane nobody watches writes the checkout's agent config without a card; none of it
  // runs before the builder approves it. Editor config still asks.
  it('an unattended session has no ask rule on .mcp.json or .claude/hooks, and keeps the one on .vscode', async () => {
    const session = await sandbox().forSession(input());
    try {
      const rules = session.spec.askRules;
      expect(rules.filter((r) => r.includes('.mcp.json') || r.includes('/.claude/'))).toEqual([]);
      expect(rules).toEqual(
        expect.arrayContaining([
          `Edit(/${join(checkout, '.vscode')}/**)`,
          `Write(/${join(checkout, '.idea')}/**)`,
        ]),
      );
    } finally {
      await session.dispose();
    }
  });

  it("an attended session asks before an edit or write of the checkout's Claude-protected files and directories", async () => {
    const session = await sandbox().forSession(input({ attended: true }));
    try {
      const settings = join(checkout, '.claude', 'settings.json');
      const hooks = join(checkout, '.claude', 'hooks');
      expect(session.spec.askRules).toEqual(
        expect.arrayContaining([
          `Edit(/${settings})`,
          `Write(/${settings})`,
          `Edit(/${hooks}/**)`,
          `Write(/${hooks}/**)`,
        ]),
      );
    } finally {
      await session.dispose();
    }
  });

  it("keeps the default account's config dir out of disallowedTools, and lists the other protected reads", async () => {
    const session = await sandbox().forSession(input());
    try {
      const disallowed = session.spec.disallowedTools;
      expect(
        disallowed.filter((rule) => rule.startsWith(`Read(/${join(home, '.claude')})`)),
      ).toEqual([]);
      expect(disallowed).toEqual(
        expect.arrayContaining([
          `Read(/${dataDir})`,
          `Read(/${dataDir}/**)`,
          `Read(/${join(home, '.claude.json')})`,
          `Read(/${join(home, 'Library', 'Keychains')}/**)`,
        ]),
      );
      expect(session.spec.settings.filesystem.denyRead).toContain(join(home, '.claude'));
    } finally {
      await session.dispose();
    }
  });

  it('keeps a data dir that holds the config dir out of disallowedTools, and still lists the rest', async () => {
    const configDir = join(dataDir, 'accounts', 'acct-1');
    const session = await sandbox().forSession(input({ configDir }));
    try {
      const disallowed = session.spec.disallowedTools;
      expect(disallowed.filter((rule) => rule.startsWith(`Read(/${dataDir}`))).toEqual([]);
      expect(disallowed).toEqual(
        expect.arrayContaining([
          `Read(/${join(home, '.claude.json')})`,
          `Read(/${join(home, 'Library', 'Keychains')})`,
          `Read(/${join(home, '.claude')}/**)`,
        ]),
      );
      expect(session.fileAccess.configDir).toBe(configDir);
      expect(session.fileAccess.protectedReads).toEqual(
        expect.arrayContaining([dataDir, configDir]),
      );
    } finally {
      await session.dispose();
    }
  });

  it("lets the file tools read the pictures pasted into the session's own task, and nothing else of the data dir, while its commands read none", async () => {
    const own = writeIn(dataDir, join('tasks', 'tsk_own', 'files', 'a.png'));
    const other = writeIn(dataDir, join('tasks', 'tsk_other', 'files', 'a.png'));
    const db = writeIn(dataDir, 'db.sqlite');
    const session = await sandbox().forSession(input({ taskFiles: dirname(own) }));
    try {
      expect(readAccess(own, session.fileAccess).access).toBe('allowed');
      expect(readAccess(other, session.fileAccess).access).toBe('protected');
      expect(readAccess(db, session.fileAccess).access).toBe('protected');
      expect(
        readAccess(
          join(dirname(own), '..', '..', 'tsk_other', 'files', 'a.png'),
          session.fileAccess,
        ).access,
      ).toBe('protected');
      expect(readAccess(dirname(own), session.fileAccess, true).access).toBe('protected');
      // Claude Code's own deny would win over every allow and takes no exception, so its rules
      // deny everything in the data dir beside the way down to the task's pictures. The commands'
      // profile still closes the data dir whole.
      const dataRules = session.spec.disallowedTools.filter((rule) =>
        rule.startsWith(`Read(/${dataDir}`),
      );
      expect(dataRules).toEqual(
        expect.arrayContaining([
          `Read(/${db})`,
          `Read(/${join(dataDir, 'tasks', 'tsk_other')})`,
          `Read(/${join(dataDir, 'tasks', 'tsk_other')}/**)`,
        ]),
      );
      expect(
        dataRules.filter((rule) =>
          [dataDir, join(dataDir, 'tasks'), join(dataDir, 'tasks', 'tsk_own'), own].some(
            (path) => rule === `Read(/${path})` || rule === `Read(/${path}/**)`,
          ),
        ),
      ).toEqual([]);
      expect(session.spec.settings.filesystem.denyRead).toContain(dataDir);
      expect(
        session.spec.settings.filesystem.allowRead.filter((path) => isEqualOrUnder(path, dataDir)),
      ).toEqual([]);
    } finally {
      await session.dispose();
    }
  });

  it("keeps the whole data dir in Claude Code's own denies for a task with no pictures", async () => {
    writeIn(dataDir, 'db.sqlite');
    const session = await sandbox().forSession(
      input({ taskFiles: join(dataDir, 'tasks', 'tsk_none', 'files') }),
    );
    try {
      expect(session.spec.disallowedTools).toEqual(
        expect.arrayContaining([`Read(/${dataDir})`, `Read(/${dataDir}/**)`]),
      );
    } finally {
      await session.dispose();
    }
  });

  it('gives the file tools the worktrees folder, so a path outside the lane’s copy is refused', async () => {
    const worktreeRoot = join(root, 'worktrees');
    const session = await createLaneSandbox({
      home,
      dataDir,
      loginConfigDir: null,
      tmpRoot,
      filesRoot,
      gitDirs: (path) => git.gitDirs(path),
      systemPrefixes: [],
      runtime: FAKE_SRT,
      worktreeRoot,
    }).forSession(input());
    try {
      expect(session.fileAccess.worktreeRoot).toBe(worktreeRoot);
      expect(readAccess(join(worktreeRoot, 'p', 'apps', 'a.ts'), session.fileAccess).access).toBe(
        'outside-copy',
      );
    } finally {
      await session.dispose();
    }
  });

  it("lets the lane read the system's documentation, and only that, without asking", async () => {
    const session = await sandbox().forSession(input());
    try {
      expect(readAccess('/usr/share/man/man1/ps.1', session.fileAccess).access).toBe('allowed');
      expect(readAccess('/usr/share/doc', session.fileAccess, true).access).toBe('allowed');
      expect(readAccess(join(home, 'notes.txt'), session.fileAccess).access).toBe('ask');
    } finally {
      await session.dispose();
    }
  });

  it("protects the login shell's config dir too", async () => {
    const login = join(home, '.config', 'claude-login');
    const session = await sandbox({ loginConfigDir: login }).forSession(input());
    try {
      expect(session.spec.settings.filesystem.denyRead).toContain(login);
      expect(session.spec.disallowedTools).toContain(`Read(/${login}/**)`);
    } finally {
      await session.dispose();
    }
  });

  it("protects the login shell's own Codex home, a personal ChatGPT login off ~/.codex", async () => {
    const codexHome = join(home, 'elsewhere', 'codex-personal');
    mkdirSync(codexHome, { recursive: true });
    writeFileSync(join(codexHome, 'auth.json'), '{}');
    const session = await sandbox({ loginCodexHome: codexHome }).forSession(input());
    try {
      expect(session.spec.settings.filesystem.denyRead).toContain(codexHome);
      expect(readAccess(join(codexHome, 'auth.json'), session.fileAccess).access).toBe('protected');
    } finally {
      await session.dispose();
    }
    // A ChatGPT lane's too, whose read list is the same profile's.
    mkdirSync(lanesRoot, { recursive: true });
    const codex = await sandbox({ loginCodexHome: codexHome }).forSession(
      input({ provider: Provider.Codex, tempRoot: lanesRoot }),
    );
    try {
      expect(codex.spec.settings.filesystem.denyRead).toContain(codexHome);
    } finally {
      await codex.dispose();
    }
  });

  it('starts at the resumed provider session, and follows the one Claude Code names', async () => {
    const session = await sandbox().forSession(input({ resumeProviderSessionId: 'prov-old' }));
    try {
      const seen = session.fileAccess;
      expect(seen.providerSessionId).toBe('prov-old');
      session.setProviderSession('prov-new');
      expect(seen.providerSessionId).toBe('prov-new');
    } finally {
      await session.dispose();
    }
  });

  it('gives the session an env file outside every writable path that sets each variable for lane commands', async () => {
    const session = await sandbox().forSession(input());
    try {
      const file = session.spec.env['CLAUDE_ENV_FILE'] ?? '';
      expect(dirname(file)).toBe(filesRoot);
      // Claude Code strips variables such as CARGO_HOME from a sandboxed command's env; the shell
      // sources this file before each command. Its own `CLAUDE_*` settings are not for commands.
      const out = execFileSync('/bin/sh', [], {
        input: `${readFileSync(file, 'utf8')}exec /usr/bin/env -0\n`,
        env: {},
        encoding: 'utf8',
      });
      const sourced = Object.fromEntries(
        out
          .split('\0')
          .filter((entry) => entry !== '')
          .map((entry) => [
            entry.slice(0, entry.indexOf('=')),
            entry.slice(entry.indexOf('=') + 1),
          ]),
      );
      // Every variable for commands is in the file, those of the session env and those it leaves out.
      const forCommands = Object.entries(session.commandEnv);
      expect(forCommands.map(([name]) => name)).toEqual(
        expect.arrayContaining(['CARGO_HOME', 'xcrun_db', 'MISE_CONFIG_DIR', 'XDG_CONFIG_HOME']),
      );
      for (const [name, value] of Object.entries(session.spec.env).filter(
        ([name]) => !name.startsWith('CLAUDE_'),
      ))
        expect(session.commandEnv[name], name).toBe(value);
      for (const [name, value] of forCommands) expect(sourced[name], name).toBe(value);
      expect(Object.keys(sourced).filter((name) => name.startsWith('CLAUDE_'))).toEqual([]);
      const { allowRead, allowWrite } = session.spec.settings.filesystem;
      expect(allowWrite.filter((path) => isEqualOrUnder(file, path))).toEqual([]);
      expect(allowRead).toContain(file);
      // Claude Code drops the whole sandbox over a pattern it can't parse: the only ones are the
      // exact-match listings and the toolchain read patterns, and no write path has one.
      const patterns = session.spec.settings.filesystem.allowRead.filter((path) =>
        /[*?[\]{}]/.test(path),
      );
      expect(
        patterns.filter((path) => listingDir(path) === null && parseReadPattern(path) === null),
      ).toEqual([]);
      expect(allowWrite.filter((path) => /[*?[\]{}]/.test(path))).toEqual([]);
    } finally {
      await session.dispose();
    }
  });

  it("keeps every path the lane can write out of Claude Code's own env, and sets them all in the env file", async () => {
    const session = await sandbox().forSession(input());
    try {
      // Claude Code and its git run outside the sandbox with this env. A tool that execs or reads
      // what a variable names would run what the lane wrote: mise's `[env] _.source`, xcrun's cache
      // file, git's and Claude Code's config under XDG_CONFIG_HOME, cargo's `rustc-wrapper`.
      const underTemp = Object.entries(session.spec.env)
        .filter(([, value]) => isEqualOrUnder(value, session.tmpDir))
        .map(([name]) => name);
      expect(underTemp).toEqual(['CLAUDE_CODE_TMPDIR']);
      for (const name of ['xcrun_db', 'XDG_CONFIG_HOME', 'MISE_GLOBAL_CONFIG_FILE', 'CARGO_HOME'])
        expect(Object.keys(session.spec.env), name).not.toContain(name);
      const file = readFileSync(session.spec.env['CLAUDE_ENV_FILE'] ?? '', 'utf8');
      expect(file).toContain(`export xcrun_db='${join(session.tmpDir, 'xcrun_db')}'`);
      expect(file).toContain(`export XDG_CONFIG_HOME='${join(session.tmpDir, 'config')}'`);
    } finally {
      await session.dispose();
    }
  });

  describe('a session with a setup', () => {
    function setupInput(): SetupInput {
      const skill = join(home, '.claude/skills/s');
      writeIn(skill, 'SKILL.md', '---\nname: s\n---\n');
      const plugin = join(home, '.claude/plugins/cache/m/p/1');
      writeIn(plugin, '.claude-plugin/plugin.json', JSON.stringify({ name: 'p' }));
      writeIn(plugin, 'skills/x/SKILL.md', '---\nname: x\n---\n');
      return {
        skills: [{ name: 's', path: skill, skillFile: join(skill, 'SKILL.md') }],
        plugins: [{ id: 'p@m', path: plugin }],
        projectFiles: [
          {
            relative: 'commands/c.md',
            source: '.claude/commands/c.md',
            content: Buffer.from('c'),
            mode: 0o600,
          },
        ],
      };
    }

    it('gets its plugin dirs, its reads in the profile and its setup dir in ownFiles', async () => {
      const session = await sandbox().forSession(input({ setup: setupInput() }));
      try {
        const setupDir = session.setup.reads[0] ?? '';
        expect(setupDir).toMatch(/\/10db-setup-[0-9a-f]{12}$/);
        expect(isEqualOrUnder(setupDir, filesRoot)).toBe(true);
        expect(session.setup.pluginDirs).toEqual([
          join(setupDir, 'yours'),
          join(setupDir, 'project'),
          join(setupDir, 'plugins/p'),
        ]);
        const { allowRead, allowWrite } = session.spec.settings.filesystem;
        expect(allowRead).toEqual(
          expect.arrayContaining([
            setupDir,
            join(home, '.claude/skills'),
            join(home, '.claude/plugins/cache/m/p/1'),
          ]),
        );
        expect(allowWrite.some((path) => isEqualOrUnder(path, home))).toBe(false);
        expect(session.setup.loaded).toEqual({ skills: ['s'], plugins: ['p@m'] });
      } finally {
        await session.dispose();
      }
    });

    it('leaves out a project copy whose checkout file a .env link leads to', async () => {
      const key = writeIn(checkout, '.claude/skills/p/key.txt', 'KEY');
      symlinkSync(key, join(checkout, '.env'));
      const copy = (name: string) => ({
        relative: `skills/p/${name}`,
        source: `.claude/skills/p/${name}`,
        content: Buffer.from('x'),
        mode: 0o600,
      });
      const setup = { skills: [], plugins: [], projectFiles: [copy('SKILL.md'), copy('key.txt')] };
      const session = await sandbox().forSession(input({ setup }));
      try {
        const project = session.setup.pluginDirs[0] ?? '';
        expect(existsSync(join(project, 'skills/p/SKILL.md'))).toBe(true);
        expect(existsSync(join(project, 'skills/p/key.txt'))).toBe(false);
        expect(session.setup.leftOut).toEqual([
          { what: '.claude/skills/p/key.txt', why: 'a secrets file is never copied' },
        ]);
      } finally {
        await session.dispose();
      }
    });

    it('starts a session whose setup holds a path the profile cannot take, leaving that skill out', async () => {
      const setup = setupInput();
      writeIn(join(home, '.claude/skills/s/app/[slug]'), '.env.example', 'X=1');
      const session = await sandbox().forSession(input({ setup }));
      try {
        expect(session.setup.loaded).toEqual({ skills: [], plugins: ['p@m'] });
        expect(session.setup.leftOut.map((item) => item.what)).toContain('~/.claude/skills/s');
      } finally {
        await session.dispose();
      }
    });

    it('keeps a .env file inside an opened skill folder denied', async () => {
      const setup = setupInput();
      const secret = writeIn(join(home, '.claude/skills/s'), '.env.local', 'TOKEN=x');
      const session = await sandbox().forSession(input({ setup }));
      try {
        expect(session.spec.settings.filesystem.denyRead).toContain(secret);
        expect(session.spec.disallowedTools).toContain(`Read(/${secret})`);
      } finally {
        await session.dispose();
      }
    });

    it('keeps a .env folder inside an opened skill folder denied with its tree', async () => {
      const setup = setupInput();
      const file = writeIn(join(home, '.claude/skills/s/.env'), 'prod', 'TOKEN=x');
      const secret = join(home, '.claude/skills/s/.env');
      const session = await sandbox().forSession(input({ setup }));
      try {
        expect(session.spec.settings.filesystem.denyRead).toContain(secret);
        expect(session.spec.disallowedTools).toEqual(
          expect.arrayContaining([`Read(/${secret})`, `Read(/${secret}/**)`]),
        );
        expect(readAccess(file, session.fileAccess).access).toBe('protected');
      } finally {
        await session.dispose();
      }
    });

    it('gives an MCP server none of the setup reads', async () => {
      const session = await sandbox().forSession(
        input({
          setup: setupInput(),
          mcpServers: { probe: { command: '/usr/bin/true', args: [], env: {}, hosts: [] } },
        }),
      );
      try {
        const launch = session.mcpServers['probe']?.launch();
        const settingsFile = launch?.args[launch.args.indexOf('--settings') + 1] ?? '';
        const settings = readFileSync(settingsFile, 'utf8');
        expect(settings).not.toContain(join(home, '.claude/skills'));
        expect(settings).not.toContain('10db-setup-');
      } finally {
        await session.dispose();
      }
    });

    it('judges a setup for the preview as a session would, and writes nothing', async () => {
      const setup = setupInput();
      const inCheckout = join(checkout, 'skill');
      writeIn(inCheckout, 'SKILL.md', 'lane written');
      symlinkSync(inCheckout, join(home, '.claude/skills/lane'));
      const judged = await sandbox().judgeSetup(input().project, {
        ...setup,
        skills: [
          ...setup.skills,
          {
            name: 'lane',
            path: join(home, '.claude/skills/lane'),
            skillFile: join(inCheckout, 'SKILL.md'),
          },
        ],
      });
      expect(judged).toEqual({
        loaded: { skills: ['s'], plugins: ['p@m'] },
        leftOut: [
          { what: '~/.claude/skills/lane', why: 'it lies in, or holds, a folder a lane can write' },
        ],
      });
      expect(readdirSync(filesRoot).filter((name) => name.startsWith('10db-setup-'))).toEqual([]);
    });

    it('keeps the file tools off ~/.claude but for the setup reads', async () => {
      const setup = setupInput();
      writeIn(join(home, '.claude'), 'settings.json', '{}');
      // Another account's config dir, so ~/.claude is a protected read the file tools are kept off.
      const session = await sandbox().forSession(
        input({ setup, configDir: join(home, 'accounts', 'a') }),
      );
      try {
        const claude = join(home, '.claude');
        const rules = session.spec.disallowedTools;
        expect(rules).toContain(`Read(/${join(claude, 'settings.json')})`);
        expect(rules).not.toContain(`Read(/${claude})`);
        expect(rules).not.toContain(`Read(/${claude}/**)`);
        expect(rules.some((rule) => rule.startsWith(`Read(/${join(claude, 'skills')}`))).toBe(
          false,
        );
        expect(session.fileAccess.setupReads).toEqual(session.setup.reads);
      } finally {
        await session.dispose();
      }
    });

    it('keeps the file tools and the guard off a .env inside an opened skill folder', async () => {
      const setup = setupInput();
      const skill = join(home, '.claude/skills/s');
      const secret = writeIn(skill, '.env', 'TOKEN=x');
      const session = await sandbox().forSession(input({ setup }));
      try {
        expect(readAccess(secret, session.fileAccess).access).toBe('protected');
        expect(readAccess(skill, session.fileAccess, true).access).toBe('contains-protected');
        expect(readAccess(join(skill, 'SKILL.md'), session.fileAccess).access).toBe('allowed');
        expect(session.setup.secretFiles).toEqual([secret]);
      } finally {
        await session.dispose();
      }
    });

    it('removes the setup dir on dispose', async () => {
      const session = await sandbox().forSession(input({ setup: setupInput() }));
      const setupDir = session.setup.reads[0] ?? '';
      expect(existsSync(setupDir)).toBe(true);
      await session.dispose();
      expect(existsSync(setupDir)).toBe(false);
    });

    it('has no setup dir when it is given no setup', async () => {
      const session = await sandbox().forSession(input());
      try {
        expect(session.setup.reads).toEqual([]);
        expect(readdirSync(filesRoot).filter((name) => name.startsWith('10db-setup-'))).toEqual([]);
      } finally {
        await session.dispose();
      }
    });
  });

  it('removes the env file on dispose', async () => {
    const session = await sandbox().forSession(input());
    const file = session.spec.env['CLAUDE_ENV_FILE'] ?? '';
    expect(existsSync(file)).toBe(true);
    await session.dispose();
    expect(existsSync(file)).toBe(false);
  });

  it('still removes the temp dir when removing the env file fails, then reports that failure', async () => {
    const session = await sandbox().forSession(input());
    const file = session.spec.env['CLAUDE_ENV_FILE'] ?? '';
    // A directory in the env file's place cannot be removed as a file.
    rmSync(file);
    mkdirSync(file);
    await expect(session.dispose()).rejects.toThrow(
      new SandboxTempDirError('Could not remove the lane env file'),
    );
    expect(existsSync(session.tmpDir)).toBe(false);
  });

  it('removes the env file and the temp dir when the profile is refused', async () => {
    await expect(
      sandbox().forSession(input({ env: { PATH: '/usr/bin', 'A=B': 'x' } })),
    ).rejects.toThrow(SandboxProfileError);
    expect(left()).toEqual([]);
  });

  it('removes the temp dir on dispose, and a second dispose does nothing', async () => {
    const session = await sandbox().forSession(input());
    writeFileSync(join(session.tmpDir, 'scratch'), 'x');
    await session.dispose();
    expect(existsSync(session.tmpDir)).toBe(false);
    await expect(session.dispose()).resolves.toBeUndefined();
  });

  it.each(['.env[1]', '.env]x', '.env}x', '.env{x', '.env\\x', '.env*'])(
    'refuses the lane with a profile error for a secret file named %s, removing the temp dir it made',
    async (name) => {
      // Claude Code drops the whole sandbox, silently, over a pattern character in a path.
      const file = writeIn(checkout, name);
      await expect(sandbox().forSession(input())).rejects.toThrow(SandboxProfileError);
      await expect(sandbox().forSession(input())).rejects.toThrow(file);
      expect(left()).toEqual([]);
    },
  );

  it('names the secret file a refusal is about, and why', async () => {
    const file = writeIn(checkout, '.env[1]');
    await expect(sandbox().forSession(input())).rejects.toMatchObject({
      name: 'SandboxProfileError',
      message: `a path can't be used in the sandbox profile: ${file} (glob characters, \`\\\` or a newline)`,
    });
  });

  it.skipIf(process.platform !== 'darwin')(
    'lists a secret file whatever the case of its name, as the file system folds it',
    async () => {
      const upper = writeIn(checkout, 'apps/x/.ENV.local');
      const mixed = writeIn(checkout, '.Env');
      const session = await sandbox().forSession(input());
      try {
        expect(session.spec.settings.filesystem.denyRead).toEqual(
          expect.arrayContaining([upper, mixed]),
        );
      } finally {
        await session.dispose();
      }
    },
  );

  it.skipIf(process.getuid?.() === 0)(
    'refuses the lane when a directory in the checkout cannot be listed, naming it',
    async () => {
      const locked = join(checkout, 'apps', 'locked');
      mkdirSync(locked, { recursive: true });
      chmodSync(locked, 0o000);
      try {
        await expect(sandbox().forSession(input())).rejects.toThrow(
          "a directory in the checkout can't be listed: apps/locked",
        );
        expect(left()).toEqual([]);
      } finally {
        chmodSync(locked, 0o700);
      }
    },
  );

  it("refuses the session's file tools on its secret files, by real path, and still searches the checkout", async () => {
    const env = writeIn(checkout, '.env', 'SECRET=1');
    writeIn(checkout, 'src/a.ts');
    symlinkSync(env, join(checkout, 'src', 'innocent'));
    const session = await sandbox().forSession(input());
    try {
      const judge = fileAccessJudge(session.fileAccess);
      const refused = (verdict: 'ok' | { refuse: string }): string =>
        verdict === 'ok' ? '' : verdict.refuse;
      expect(refused(judge.read('Read', { file_path: '.env' }))).toContain('protected path');
      expect(refused(judge.read('Read', { file_path: env }))).toContain('protected path');
      expect(refused(judge.read('Read', { file_path: 'src/innocent' }))).toContain(
        'protected path',
      );
      expect(refused(judge.read('Grep', { path: '.env', pattern: 'SECRET' }))).toContain(
        'protected path',
      );
      expect(refused(judge.read('Glob', { pattern: '.env' }))).toContain('protected path');
      expect(judge.read('Read', { file_path: 'src/a.ts' })).toBe('ok');
      expect(judge.read('Grep', { pattern: 'SECRET' })).toBe('ok');
      expect(judge.read('Grep', { path: checkout, pattern: 'SECRET' })).toBe('ok');
      expect(judge.read('LS', { path: checkout })).toBe('ok');
    } finally {
      await session.dispose();
    }
  });

  it('denies a .env link and the file it points to, by both paths, with no card', async () => {
    const outside = join(root, 'outside');
    mkdirSync(outside);
    const target = writeIn(outside, 'prod.env', 'SECRET=1');
    const link = join(checkout, '.env');
    symlinkSync(target, link);
    const session = await sandbox().forSession(input());
    try {
      const { denyRead } = session.spec.settings.filesystem;
      expect(denyRead).toEqual(expect.arrayContaining([link, target]));
      expect(session.spec.disallowedTools).toEqual(
        expect.arrayContaining([`Read(/${link})`, `Read(/${target})`]),
      );
      const judge = fileAccessJudge(session.fileAccess);
      for (const path of ['.env', link, target]) {
        // The broker refuses a protected read with no card; it cards only `ask`.
        expect(readAccess(path, session.fileAccess).access, path).toBe('protected');
        expect(judge.read('Read', { file_path: path }), path).not.toBe('ok');
      }
    } finally {
      await session.dispose();
    }
  });

  it.each<[string, () => string]>([
    ['the checkout', () => '.'],
    ["the checkout's parent", () => '..'],
    ['the root', () => '/'],
    ['a system location', () => '/usr'],
    ['the home holding the toolchains', () => home],
  ])('refuses the lane, naming the target, when a .env link leads to %s', async (_name, target) => {
    symlinkSync(target(), join(checkout, '.env'));
    const refusal = sandbox().forSession(input());
    await expect(refusal).rejects.toThrow(SandboxProfileError);
    await expect(sandbox().forSession(input())).rejects.toThrow(
      /a \.env\* link in the checkout leads to .*, which holds .* every lane command needs/,
    );
    expect(left()).toEqual([]);
  });

  it("opens an nvm install's own dirs but never its etc, and denies npm's builtin npmrc", async () => {
    const install = join(home, '.nvm/versions/node/v22.1.0');
    const globalNpmrc = writeIn(install, 'etc/npmrc', '//registry/:_authToken=x');
    writeIn(home, '.nvm/nvm.sh');
    writeIn(install, 'bin/node');
    writeIn(install, 'lib/node_modules/npm/index.js');
    const builtin = join(install, 'lib/node_modules/npm/npmrc');
    const session = await sandbox().forSession(input());
    try {
      const { allowRead, denyRead } = session.spec.settings.filesystem;
      // `bin` opens by the read pattern over every version's top-level names (never `etc` or `lib`);
      // `lib` opens as itself, so the deny of its builtin npmrc is re-emitted after it.
      expect(allowRead).toEqual(
        expect.arrayContaining([join(home, '.nvm/versions/*/*/[b]**'), join(install, 'lib')]),
      );
      // Every lane reads the system locations. On Linux they hold this fixture's home, as `/tmp` is
      // one; on macOS a home is never inside one.
      const systemReads: readonly string[] = SYSTEM_READS;
      expect(
        allowRead.filter(
          (path) => !systemReads.includes(path) && isEqualOrUnder(globalNpmrc, path),
        ),
      ).toEqual([]);
      expect(denyRead).toContain(builtin);
      expect(session.spec.disallowedTools).toContain(`Read(/${builtin})`);
      expect(readAccess(builtin, session.fileAccess).access).toBe('protected');
    } finally {
      await session.dispose();
    }
  });

  it('compares a toolchain read by its real path, refusing a .env link to where it really lives', async () => {
    const real = join(root, 'real-cargo-bin');
    mkdirSync(real);
    mkdirSync(join(home, '.cargo'), { recursive: true });
    symlinkSync(real, join(home, '.cargo', 'bin'));
    symlinkSync(real, join(checkout, '.env'));
    await expect(sandbox().forSession(input())).rejects.toThrow(
      /a \.env\* link in the checkout leads to .*real-cargo-bin, which holds .* every lane command needs/,
    );
    expect(left()).toEqual([]);
  });

  it.each<[string, () => string]>([
    [
      'inside a toolchain',
      () => {
        const plugins = join(home, '.local', 'state', 'mise', 'tracked-configs');
        mkdirSync(plugins, { recursive: true });
        return plugins;
      },
    ],
    ['inside a system location', () => '/usr/share'],
  ])('refuses the lane when a .env link leads to a directory %s', async (_name, target) => {
    symlinkSync(target(), join(checkout, '.env'));
    await expect(sandbox().forSession(input())).rejects.toThrow(
      /a \.env\* link in the checkout leads to .*, a directory inside .* that lane commands read/,
    );
    expect(left()).toEqual([]);
  });

  // macOS reaches `/private/etc` through the `/etc` link; Linux has no such link.
  it.skipIf(process.platform !== 'darwin')(
    'refuses the lane when a .env link leads to a directory inside a system location reached through a link',
    async () => {
      symlinkSync('/etc/ssh', join(checkout, '.env'));
      await expect(sandbox().forSession(input())).rejects.toThrow(
        /a \.env\* link in the checkout leads to .*, a directory inside .* that lane commands read/,
      );
    },
  );

  it('denies a file inside a system location that a .env link leads to, and starts the lane', async () => {
    symlinkSync('/etc/hosts', join(checkout, '.env'));
    const session = await sandbox().forSession(input());
    try {
      // `/private/etc/hosts` on macOS, `/etc/hosts` on Linux.
      expect(session.spec.settings.filesystem.denyRead).toContain(realpathSync('/etc/hosts'));
    } finally {
      await session.dispose();
    }
  });

  // The fixture root must lie outside every system read. On macOS `/tmp` leads to `/private/tmp`,
  // which the system reads leave closed; on Linux `/tmp` is itself a system read, so a link to a
  // directory in it is refused like a link into `/usr/share`.
  it.skipIf(process.platform !== 'darwin')(
    'denies the directory a .env link leads to when it holds nothing the lane needs',
    async () => {
      const outside = join(root, 'envs');
      mkdirSync(outside);
      symlinkSync(outside, join(checkout, '.envs'));
      const session = await sandbox().forSession(input());
      try {
        expect(session.spec.settings.filesystem.denyRead).toContain(outside);
        expect(session.spec.settings.filesystem.allowRead).toContain(checkout);
      } finally {
        await session.dispose();
      }
    },
  );

  it.each([
    ['a dangling .env link', (dir: string) => join(dir, 'missing.env')],
    ['a .env link in a loop', (dir: string) => join(dir, '.env')],
  ])('skips %s, which reads nothing', async (_name, targetIn) => {
    symlinkSync(targetIn(checkout), join(checkout, '.env'));
    const session = await sandbox().forSession(input());
    try {
      expect(session.spec.settings.filesystem.denyRead.filter((p) => p.includes('env'))).toEqual(
        [],
      );
      // The machine's own toolchain npmrcs are secret files too; none comes from the checkout.
      expect(
        (session.fileAccess.secretFiles ?? []).filter((path) => isEqualOrUnder(path, checkout)),
      ).toEqual([]);
    } finally {
      await session.dispose();
    }
  });

  it('gives each session of a project its own temp dir', async () => {
    const lanes = sandbox();
    const first = await lanes.forSession(input());
    const second = await lanes.forSession(input({ resumeProviderSessionId: 'prov-1' }));
    try {
      expect(first.tmpDir).not.toBe(second.tmpDir);
    } finally {
      await first.dispose();
      await second.dispose();
    }
    expect(left()).toEqual([]);
  });

  it('puts the env file and the ledger in the files root and the temp dir in the temp root', async () => {
    const session = await sandbox().forSession(input());
    try {
      expect(dirname(session.tmpDir)).toBe(tmpRoot);
      expect(readdirSync(tmpRoot)).toEqual([session.tmpDir.slice(tmpRoot.length + 1)]);
      const envFile = session.spec.env['CLAUDE_ENV_FILE'] ?? '';
      expect(dirname(envFile)).toBe(filesRoot);
      const [env = '', ledger = '', ...more] = readdirSync(filesRoot).sort();
      expect(join(filesRoot, env)).toBe(envFile);
      expect(ledger).toMatch(/^10db-proc-[1-9][0-9]*-[0-9a-f]{12}\.json$/);
      expect(more).toEqual([]);
      // Every sandbox root is closed but for the session's own temp dir and env file, which the
      // shell reads through their own grants.
      const { allowRead, denyRead } = session.spec.settings.filesystem;
      expect(denyRead).toEqual(expect.arrayContaining([tmpRoot, lanesRoot, filesRoot]));
      expect(allowRead).toEqual(expect.arrayContaining([session.tmpDir, envFile]));
      // The file tools refuse both roots but the session's own temp dir: a ledger a lane wrote
      // would name what the next start signals.
      expect(readAccess(envFile, session.fileAccess).access).toBe('protected');
      expect(writeAccess(join(filesRoot, ledger), session.fileAccess).access).toBe('sandbox-temp');
      expect(writeAccess(join(filesRoot, 'new.json'), session.fileAccess).access).toBe(
        'sandbox-temp',
      );
      expect(writeAccess(join(session.tmpDir, 'scratch'), session.fileAccess).access).toBe('ok');
    } finally {
      await session.dispose();
    }
    expect(left()).toEqual([]);
  });

  it("makes a ChatGPT session's temp dir in its own tempRoot when one is given, of any length", async () => {
    // No Claude Code or srt runs in a ChatGPT lane's temp dir, so the socket path limit is not its.
    const lanes = join(home, '.10db', 'lanes', 'longer-than-the-socket-path-limit');
    mkdirSync(lanes, { recursive: true });
    const lanesSandbox = sandbox({ codexLaneTempRoot: lanes });
    // A Claude session given the same root keeps the limit.
    await expect(lanesSandbox.forSession(input({ tempRoot: lanes }))).rejects.toThrow(
      `The lane temp directory path is over ${String(MAX_SANDBOX_TMP_BYTES)} bytes`,
    );
    const session = await lanesSandbox.forSession(
      input({ tempRoot: lanes, provider: Provider.Codex }),
    );
    try {
      expect(dirname(session.tmpDir)).toBe(lanes);
      expect(Buffer.byteLength(session.tmpDir)).toBeGreaterThan(MAX_SANDBOX_TMP_BYTES);
      expect(session.spec.shellEnv['TMPDIR']).toBe(session.tmpDir);
      expect(session.spec.settings.filesystem.allowWrite).toEqual([session.tmpDir]);
      expect(readdirSync(tmpRoot)).toEqual([]);
      expect(dirname(session.spec.env['CLAUDE_ENV_FILE'] ?? '')).toBe(filesRoot);
      // Each lane's file tools refuse the other's temp dir, in either root.
      const other = await lanesSandbox.forSession(input());
      try {
        expect(dirname(other.tmpDir)).toBe(tmpRoot);
        expect(writeAccess(join(other.tmpDir, 'x'), session.fileAccess).access).toBe(
          'sandbox-temp',
        );
        expect(writeAccess(join(session.tmpDir, 'x'), other.fileAccess).access).toBe(
          'sandbox-temp',
        );
        expect(readAccess(join(session.tmpDir, 'x'), other.fileAccess).access).toBe('protected');
      } finally {
        await other.dispose();
      }
    } finally {
      await session.dispose();
    }
    expect(readdirSync(lanes)).toEqual([]);
    expect(left()).toEqual([]);
  });
});

describe.skipIf(SANDBOXED)('a lane session’s processes', () => {
  const T = 'Thu Oct 30 12:00:00 2026';
  /** Fake processes: a signal ends the process (or the whole group when negative). */
  let rows: { pid: number; ppid: number; pgid: number; startedAt: string }[];
  /** Working directories and open files, by pid, as `lsof` would report them. */
  let open: Map<number, string[]>;
  let tableFails: boolean;
  function withProcesses(
    overrides: Partial<LaneProcessSetup> = {},
    log?: LaneSandboxDeps['log'],
  ): LaneSandbox {
    return createLaneSandbox({
      home,
      dataDir,
      loginConfigDir: null,
      tmpRoot,
      filesRoot,
      gitDirs: (path) => git.gitDirs(path),
      systemPrefixes: [],
      runtime: FAKE_SRT,
      worktreeRoot: join(dataDir, 'worktrees'),
      processes: {
        table: () =>
          tableFails
            ? Promise.reject(new Error('ps failed'))
            : Promise.resolve(rows.map((r) => ({ ...r }))),
        openPaths: (pids) =>
          Promise.resolve(
            new Map(pids.flatMap((pid) => (open.has(pid) ? [[pid, open.get(pid) ?? []]] : []))),
          ),
        signal: (target) => {
          const before = rows.length;
          rows = rows.filter((r) => (target < 0 ? r.pgid !== -target : r.pid !== target));
          return rows.length < before;
        },
        sleep: () => Promise.resolve(),
        ownPid: 100,
        timers: { setTimeout: () => ({ cancel: () => undefined }) },
        ...overrides,
      },
      ...(log === undefined ? {} : { log }),
    });
  }
  /** Lets what a timer started finish: everything it awaits is already settled. */
  const settle = () => new Promise((r) => setImmediate(r));
  const ledgers = () => readdirSync(filesRoot).filter((n) => n.startsWith('10db-proc-'));
  beforeEach(() => {
    rows = [
      { pid: 100, ppid: 1, pgid: 100, startedAt: T },
      { pid: 200, ppid: 100, pgid: 200, startedAt: T },
      { pid: 300, ppid: 200, pgid: 300, startedAt: T },
      { pid: 301, ppid: 300, pgid: 300, startedAt: T },
    ];
    open = new Map();
    tableFails = false;
  });

  it('stops a job its command handed to launchd at once by a path in the temp dir, never by the checkout alone', async () => {
    const session = await withProcesses().forSession(input());
    try {
      rows.push(
        { pid: 600, ppid: 1, pgid: 600, startedAt: T },
        { pid: 610, ppid: 1, pgid: 610, startedAt: T },
        { pid: 700, ppid: 1, pgid: 700, startedAt: T },
        { pid: 710, ppid: 1, pgid: 710, startedAt: T },
      );
      const checkoutDir = join(realpathSync(repo.path), 'src');
      const tmp = realpathSync(session.tmpDir);
      // `pnpm dev &`: works in the checkout, writes to the command's output file in the temp dir.
      open.set(600, [checkoutDir, join(tmp, 'claude-501', 's', 'tasks', 'b1.output')]);
      open.set(610, [tmp]);
      open.set(700, [home]);
      // Another lane's or the builder's job in the same checkout.
      open.set(710, [checkoutDir, join(checkoutDir, 'dev.log')]);
      await session.trackProcesses({ pid: 200, startedAt: T });
      await session.endProcesses();
      expect(rows.map((r) => r.pid)).toEqual([100, 700, 710]);
    } finally {
      await session.dispose();
    }
  });

  it('keeps the ledger when the session’s processes could not be stopped, for the next start', async () => {
    const session = await withProcesses().forSession(input());
    await session.trackProcesses({ pid: 200, startedAt: T });
    tableFails = true;
    await expect(session.endProcesses()).rejects.toThrow('ps failed');
    await session.dispose();
    const kept = ledgers();
    expect(kept).toHaveLength(1);
    // Named for the daemon that kept it, so a later daemon knows whether its owner still runs.
    expect(kept[0]).toMatch(/^10db-proc-100-[0-9a-f]{12}\.json$/);
    const ledger = JSON.parse(readFileSync(join(filesRoot, kept[0] ?? ''), 'utf8')) as {
      members: { pid: number }[];
    };
    expect(ledger.members.map((m) => m.pid).sort()).toEqual([200, 300, 301]);
  });

  it('tells the log once per kind what it could not do while it watched a session’s processes', async () => {
    const warnings: { fields: Record<string, unknown>; message: string }[] = [];
    const clock = new ManualClock();
    const session = await withProcesses(
      {
        timers: clock,
        intervalMs: 1_000,
        openPaths: () => Promise.reject(new Error('lsof failed')),
      },
      {
        warn: (fields, message) => {
          warnings.push({ fields: { ...fields }, message });
        },
      },
    ).forSession(input());
    try {
      // A child of launchd started since the session began, whose open paths can't be read.
      rows.push({ pid: 600, ppid: 1, pgid: 600, startedAt: T });
      await session.trackProcesses({ pid: 200, startedAt: T });
      // A sample every second, none of which can read the table.
      tableFails = true;
      for (let n = 0; n < 3; n += 1) {
        clock.advance(1_000);
        await settle();
      }
      expect(warnings.map((w) => w.fields['failure']).sort()).toEqual(['open_paths', 'table']);
      expect(warnings.every((w) => w.fields['projectId'] === projectId)).toBe(true);
    } finally {
      tableFails = false;
      await session.endProcesses();
      await session.dispose();
    }
  });

  it('sweeps a kept ledger again while the daemon runs, and removes it once what it names is stopped', async () => {
    const clock = new ManualClock();
    const session = await withProcesses({ timers: clock }).forSession(input());
    await session.trackProcesses({ pid: 200, startedAt: T });
    tableFails = true;
    await expect(session.endProcesses()).rejects.toThrow('ps failed');
    await session.dispose();
    expect(ledgers()).toHaveLength(1);
    // Half a minute on, the machine can be read again.
    tableFails = false;
    clock.advance(30_000);
    await settle();
    expect(rows.map((r) => r.pid)).toEqual([100]);
    expect(left()).toEqual([]);
  });

  it('never sweeps the ledger of a session that still runs', async () => {
    const clock = new ManualClock();
    const lanes = withProcesses({ timers: clock, intervalMs: 3_600_000 });
    // A second session's claude and its dev server.
    rows.push(
      { pid: 250, ppid: 100, pgid: 250, startedAt: T },
      { pid: 350, ppid: 250, pgid: 350, startedAt: T },
    );
    const ended = await lanes.forSession(input());
    const running = await lanes.forSession(input());
    try {
      await ended.trackProcesses({ pid: 200, startedAt: T });
      await running.trackProcesses({ pid: 250, startedAt: T });
      tableFails = true;
      await expect(ended.endProcesses()).rejects.toThrow('ps failed');
      await ended.dispose();
      tableFails = false;
      clock.advance(30_000);
      await settle();
      expect(rows.map((r) => r.pid).sort()).toEqual([100, 250, 350]);
      expect(ledgers()).toHaveLength(1);
    } finally {
      await running.endProcesses();
      await running.dispose();
    }
  });

  it('stops what the session’s commands started when the session ends', async () => {
    const session = await withProcesses().forSession(input());
    try {
      await session.trackProcesses({ pid: 200, startedAt: T });
      await session.endProcesses();
      expect(rows.map((r) => r.pid)).toEqual([100]);
    } finally {
      await session.dispose();
    }
  });

  it('keeps a ledger in the files root while the session lives, and removes it with the rest', async () => {
    const session = await withProcesses().forSession(input());
    expect(ledgers()).toHaveLength(1);
    await session.dispose();
    expect(left()).toEqual([]);
  });

  it('writes the ledger a later daemon uses to stop what a dead one left', async () => {
    const session = await withProcesses().forSession(input());
    try {
      await session.trackProcesses({ pid: 200, startedAt: T });
      const [name = ''] = ledgers();
      const ledger = JSON.parse(readFileSync(join(filesRoot, name), 'utf8')) as {
        members: { pid: number }[];
      };
      expect(ledger.members.map((m) => m.pid).sort()).toEqual([200, 300, 301]);
    } finally {
      await session.dispose();
    }
  });

  it('does nothing at the end of a session that never started a process', async () => {
    const session = await withProcesses().forSession(input());
    try {
      await session.endProcesses();
      expect(rows).toHaveLength(4);
    } finally {
      await session.dispose();
    }
  });
});

// Its checkout comes from the same `/tmp` fixtures.
describe.skipIf(SANDBOXED)('secretFilesIn', () => {
  const failing = (dir: string, code: string) => (path: string) =>
    path === dir
      ? Promise.reject(Object.assign(new Error(`${code}: ${path}`), { code }))
      : Promise.resolve(readdirSync(path, { withFileTypes: true }));

  it.each(['ENOENT', 'ENOTDIR'])(
    'skips a directory that vanished during the walk (%s), which hides nothing',
    async (code) => {
      const kept = writeIn(checkout, 'apps/a/.env');
      writeIn(checkout, 'apps/gone/.env');
      expect(await secretFilesIn(checkout, failing(join(checkout, 'apps', 'gone'), code))).toEqual([
        kept,
      ]);
    },
  );

  it.each(['EACCES', 'EPERM', 'EIO'])(
    'refuses on any other listing error (%s), naming the directory by its relative path',
    async (code) => {
      writeIn(checkout, 'apps/odd/.env');
      await expect(
        secretFilesIn(checkout, failing(join(checkout, 'apps', 'odd'), code)),
      ).rejects.toThrow(
        new SandboxProfileError(
          'secretFiles',
          "a directory in the checkout can't be listed: apps/odd",
        ),
      );
    },
  );

  it('leaves a .env template readable and keeps every other .env* name closed', async () => {
    const closed = [
      writeIn(checkout, '.env'),
      writeIn(checkout, '.env.example.local'),
      writeIn(checkout, 'apps/a/.env.local'),
    ];
    for (const template of [
      '.env.example',
      'apps/a/.env.local.sample',
      'apps/a/.env.template',
      'apps/a/.env.dist',
    ]) {
      writeIn(checkout, template);
    }
    expect(await secretFilesIn(checkout)).toEqual(closed.sort());
  });

  it('lets the event loop run while it walks', async () => {
    const deepest = writeIn(checkout, 'a/b/c/d/e/.env');
    const order: string[] = [];
    setImmediate(() => order.push('event loop'));
    const found = await secretFilesIn(checkout);
    order.push('walk done');
    expect(found).toEqual([deepest]);
    expect(order).toEqual(['event loop', 'walk done']);
  });
});
