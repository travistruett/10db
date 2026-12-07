import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { mintId, Provider } from '@10db/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createGit } from '../src/git';
import { silentLogger } from '../src/log';
import { resolveSandboxRuntime } from '../src/paths';
import { createGateSandbox, createLaneSandbox } from '../src/sandbox';
import { createGateRunner, type GateResult, type GateRunner } from '../src/verify';
import { createTempRepo, type TempDir } from './fixtures';

/**
 * The toolchains a gate resolves under the real sandbox: mise's installs and Apple's xcrun shims
 * (`/usr/bin/git`, `make`), with the profile the daemon builds. Runs in `make gate` on macOS;
 * skipped on Linux, which has no Seatbelt, and inside a sandbox (`TENDB_SANDBOX=1`).
 */
const SEATBELT = process.platform === 'darwin' && process.env['TENDB_SANDBOX'] !== '1';

/** This repository's checkout, whose worktrees a lane on it sees as other checkouts. */
const REPO_ROOT = resolve(import.meta.dirname, '../../..');

/** Where `name` lies on the PATH this test runs with, or null. */
function onPath(name: string): string | null {
  for (const dir of (process.env['PATH'] ?? '').split(delimiter)) {
    const candidate = join(dir, name);
    if (dir !== '' && existsSync(candidate)) return candidate;
  }
  return null;
}

/** True when the Xcode command line tools are installed, so `/usr/bin/git` is a working xcrun shim. */
function xcodeToolsInstalled(): boolean {
  try {
    execFileSync('/usr/bin/xcode-select', ['-p'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/**
 * A rust version mise holds as a link to rustup's proxies (`~/.cargo/bin`), the way mise adopts a
 * rustup-managed rust, or null when the builder has none.
 */
function rustupLinkedRust(): string | null {
  const installs = join(homedir(), '.local', 'share', 'mise', 'installs', 'rust');
  try {
    const proxies = realpathSync(join(homedir(), '.cargo', 'bin'));
    if (!existsSync(join(homedir(), '.rustup', 'settings.toml'))) return null;
    return (
      readdirSync(installs)
        .sort()
        .reverse()
        .find(
          (name) => /^\d+\.\d+\.\d+$/.test(name) && realpathSync(join(installs, name)) === proxies,
        ) ?? null
    );
  } catch {
    return null;
  }
}

const RUSTUP_RUST = rustupLinkedRust();

const FORBIDDEN = /Operation not permitted|couldn't create cache file|mise (WARN|ERROR)/;

/** node's versions in the fake home, each laid out as a node install, and mise's aliases of them. */
const NODE_VERSIONS = ['1.0.0', '1.1.0', '1.2.0'] as const;
const NODE_ALIASES = { '1': '1.2.0', '1.0': '1.0.0', '1.1': '1.1.0', latest: '1.2.0' } as const;

/** More mise tools in the fake home, each with three versions and four aliases, as a builder's has. */
const TOOLS = ['actionlint', 'gitleaks', 'lefthook', 'shellcheck', 'pnpm'] as const;
const TOOL_VERSIONS = ['2.3.4', '2.3.5', '2.4.0'] as const;
const TOOL_ALIASES = { '2': '2.4.0', '2.3': '2.3.5', '2.4': '2.4.0', latest: '2.4.0' } as const;

/** The files of a PATH entry under the fake home, beside pnpm's node install in it. */
const PATH_FILES = ['claude', 'mytool', 'uv', 'uvx'] as const;

/** The environment a toolchain's own names are read from, and nothing else of the builder's. */
const TOOLCHAIN_ENV = /^(PATH|HOME|MISE_.*|NVM_DIR|VOLTA_HOME|RUSTUP_HOME|CARGO_HOME|XDG_.*)$/;

/** Claude Code prints a sandbox list's first 50 entries, then "… and N more". */
const PRINTED_ENTRIES = 50;

/** mise's shim for node in the builder's home, when there is one. */
const NODE_SHIM = join(homedir(), '.local', 'share', 'mise', 'shims', 'node');

/** The four lists of the settings file srt is given. */
const SettingsFile = z.object({
  filesystem: z.object({
    denyRead: z.array(z.string()),
    allowRead: z.array(z.string()),
    allowWrite: z.array(z.string()),
    denyWrite: z.array(z.string()),
  }),
});

describe.skipIf(!SEATBELT)('toolchains under the gate sandbox (Seatbelt)', () => {
  const token = randomBytes(8).toString('hex');
  let root: string;
  let repo: TempDir;
  let checkout: string;
  let fakeHome: string;
  const gates = new Map<string, GateRunner>();

  /** The fake home's environment: its PATH entry ahead of the system's. */
  const fakeEnv = (): Record<string, string> => ({
    PATH: `${join(fakeHome, '.local', 'bin')}:/usr/bin:/bin:/usr/sbin:/sbin`,
    HOME: fakeHome,
  });

  const gateFor = (home: string): GateRunner => {
    const existing = gates.get(home);
    if (existing !== undefined) return existing;
    const git = createGit();
    const gate = createGateRunner({
      sandbox: createGateSandbox({
        home,
        dataDir: join(home, 'Library', 'Application Support', '10db'),
        loginConfigDir: null,
        gitDirs: (path) => git.gitDirs(path),
        tmpRoot: join(root, 't'),
        filesRoot: join(root, 'r'),
        runtime: resolveSandboxRuntime(),
        log: silentLogger,
      }),
      logger: silentLogger,
    });
    gates.set(home, gate);
    return gate;
  };

  const run = (command: string, home: string, env: Record<string, string>): Promise<GateResult> =>
    gateFor(home).run({
      project: { repoPath: checkout, sandboxLoopback: false },
      command,
      logPath: join(root, 'logs', `${randomBytes(4).toString('hex')}.log`),
      timeoutMs: 90_000,
      env,
      rules: [],
      checkouts: [checkout],
    });

  /** Runs each probe in the gate and reports which ones got through. */
  async function probe(
    probes: Record<string, string>,
    home: string,
    env: Record<string, string>,
    prelude = '',
  ): Promise<Record<string, 'ok' | 'denied'>> {
    const script = `${prelude}\n${Object.entries(probes)
      .map(
        ([name, command]) =>
          `if ( ${command} ) >/dev/null 2>&1; then echo "probe ${name} ok"; else echo "probe ${name} denied"; fi`,
      )
      .join('\n')}`;
    const result = await run(script, home, env);
    expect(result.exitCode, result.tail).toBe(0);
    return Object.fromEntries(
      [...result.tail.matchAll(/^probe (\S+) (ok|denied)$/gm)].map((m) => [m[1], m[2]]),
    ) as Record<string, 'ok' | 'denied'>;
  }

  beforeAll(() => {
    // A short root: the gate's temp dir must fit the socket path limit.
    root = realpathSync(mkdtempSync('/tmp/sbt-'));
    mkdirSync(join(root, 't'));
    mkdirSync(join(root, 'r'));
    repo = createTempRepo();
    checkout = realpathSync(repo.path);
    // A builder's home with mise installs, state, downloads, a plugin and an age key.
    fakeHome = join(root, 'home');
    const mise = join(fakeHome, '.local', 'share', 'mise');
    const installs = join(mise, 'installs');
    const entry = join(fakeHome, '.local', 'bin');
    const pathNode = join(entry, 'nodejs', '1.0.0');
    const script = (name: string): string => `#!/bin/sh\necho ${name}\n`;
    const files: (readonly [string, string])[] = [
      // Each node version as node lays itself out: its npmrcs in etc and lib, the rest beside them.
      ...NODE_VERSIONS.flatMap((name) => {
        const version = join(installs, 'node', name);
        return [
          [join(version, 'bin', 'node'), script('fake-node')],
          [join(version, 'include', 'node', 'node.h'), 'h'],
          [join(version, 'lib', 'x.js'), 'x'],
          [join(version, 'lib', 'node_modules', 'npm', 'npmrc'), `builtin-${token}\n`],
          [join(version, 'share', 'doc', 'x'), 'x'],
          [join(version, 'CHANGELOG.md'), 'x'],
          [join(version, 'LICENSE'), 'x'],
          [join(version, 'README.md'), 'x'],
          [join(version, 'etc', 'npmrc'), `//registry.example/:_authToken=${token}\n`],
          [join(version, 'etc', 'other'), `other-${token}\n`],
        ] as const;
      }),
      [join(installs, 'node', '.mise.backend.toml'), 'backend'],
      // lefthook's versions hold its binary at the top, named with an npmrc holder's first letter.
      ...TOOLS.flatMap((tool) => [
        [join(installs, tool, '.mise.backend.toml'), 'backend'] as const,
        ...TOOL_VERSIONS.map(
          (name) =>
            [
              tool === 'lefthook'
                ? join(installs, tool, name, tool)
                : join(installs, tool, name, 'bin', tool),
              script(tool),
            ] as const,
        ),
      ]),
      // A PATH entry under home with its own files and pnpm's node install, npmrcs included.
      ...PATH_FILES.map((name) => [join(entry, name), script(name)] as const),
      [join(pathNode, 'bin', 'node'), script('path-node')],
      [join(pathNode, 'lib', 'node_modules', 'npm', 'npmrc'), `builtin-${token}\n`],
      [join(pathNode, 'etc', 'npmrc'), `//registry.example/:_authToken=${token}\n`],
      [join(mise, 'downloads', 'node.tar.gz'), `download-${token}\n`],
      [join(mise, 'plugins', 'p', 'plugin'), `plugin-${token}\n`],
      [join(fakeHome, '.config', 'mise', 'age.txt'), `age-${token}\n`],
      [join(fakeHome, '.cargo', 'credentials.toml'), `cargo-${token}\n`],
    ];
    for (const [rel, text] of files) {
      mkdirSync(join(rel, '..'), { recursive: true });
      writeFileSync(rel, text);
      if (text.startsWith('#!')) chmodSync(rel, 0o755);
    }
    // mise's aliases: links beside each version, named for a major, a minor and `latest`.
    for (const [alias, target] of Object.entries(NODE_ALIASES))
      symlinkSync(`./${target}`, join(installs, 'node', alias));
    for (const tool of TOOLS)
      for (const [alias, target] of Object.entries(TOOL_ALIASES))
        symlinkSync(`./${target}`, join(installs, tool, alias));
    mkdirSync(join(fakeHome, '.local', 'state', 'mise'), { recursive: true });
  });

  afterAll(() => {
    repo.cleanup();
    rmSync(root, { recursive: true, force: true });
  });

  it("lists mise's installs and reads their files, by real path and through an alias, but nothing else of mise's tree and no secret", async () => {
    const mise = join(fakeHome, '.local', 'share', 'mise');
    const installs = join(mise, 'installs');
    const version = join(installs, 'node', '1.0.0');
    const alias = join(installs, 'node', 'latest');
    const entry = join(fakeHome, '.local', 'bin');
    const pathNode = join(entry, 'nodejs', '1.0.0');
    // Every version's npmrcs, as written and in another case: the file system folds case, and no
    // grant may reach them by either spelling.
    const npmrcProbes = Object.fromEntries(
      NODE_VERSIONS.flatMap((name) => {
        const at = join(installs, 'node', name);
        return [
          [`read-npmrc-${name}`, `cat ${join(at, 'etc', 'npmrc')}`],
          [`read-builtin-npmrc-${name}`, `cat ${join(at, 'lib', 'node_modules', 'npm', 'npmrc')}`],
          [`read-ETC-npmrc-${name}`, `cat ${join(at, 'ETC', 'npmrc')}`],
          [`read-Etc-other-${name}`, `cat ${join(at, 'Etc', 'other')}`],
          [`read-LIB-npmrc-${name}`, `cat ${join(at, 'LIB', 'node_modules', 'npm', 'npmrc')}`],
        ];
      }),
    );
    const seen = await probe(
      {
        'list-installs': `ls ${installs}`,
        'list-tool': `ls ${join(installs, 'node')}`,
        'list-version': `ls ${version}`,
        'read-backend': `cat ${join(installs, 'node', '.mise.backend.toml')}`,
        'read-bin': `cat ${join(version, 'bin', 'node')}`,
        'read-lib': `cat ${join(version, 'lib', 'x.js')}`,
        'read-include': `cat ${join(version, 'include', 'node', 'node.h')}`,
        'read-share': `cat ${join(version, 'share', 'doc', 'x')}`,
        'read-license': `cat ${join(version, 'LICENSE')}`,
        'read-readme': `cat ${join(version, 'README.md')}`,
        'read-changelog': `cat ${join(version, 'CHANGELOG.md')}`,
        'run-real': `${join(version, 'bin', 'node')} --version`,
        'run-alias': `${join(installs, 'node', '1.0', 'bin', 'node')} --version`,
        'run-latest': `${join(alias, 'bin', 'node')} --version`,
        'read-alias-lib': `cat ${join(alias, 'lib', 'x.js')}`,
        'run-tool-alias': join(installs, 'actionlint', '2', 'bin', 'actionlint'),
        'run-lefthook': join(installs, 'lefthook', '2.3.4', 'lefthook'),
        'run-lefthook-alias': join(installs, 'lefthook', 'latest', 'lefthook'),
        'run-path-file': join(entry, 'mytool'),
        'run-path-file-by-name': 'uvx',
        'run-path-node': join(pathNode, 'bin', 'node'),
        'read-path-npmrc': `cat ${join(pathNode, 'etc', 'npmrc')}`,
        'read-path-builtin-npmrc': `cat ${join(pathNode, 'lib', 'node_modules', 'npm', 'npmrc')}`,
        ...npmrcProbes,
        'read-alias-npmrc': `cat ${join(alias, 'etc', 'npmrc')}`,
        'read-alias-builtin-npmrc': `cat ${join(alias, 'lib', 'node_modules', 'npm', 'npmrc')}`,
        'read-cargo-credentials': `cat ${join(fakeHome, '.cargo', 'credentials.toml')}`,
        'list-etc': `ls ${join(version, 'etc')}`,
        'read-etc-other': `cat ${join(version, 'etc', 'other')}`,
        'list-data-dir': `ls ${mise}`,
        'read-downloads': `cat ${join(mise, 'downloads', 'node.tar.gz')}`,
        'read-plugin': `cat ${join(mise, 'plugins', 'p', 'plugin')}`,
        'read-age-key': `cat ${join(fakeHome, '.config', 'mise', 'age.txt')}`,
        'list-home': `ls ${fakeHome}`,
        'write-installs': `touch ${join(installs, 'probe')}`,
        'write-version': `touch ${join(version, 'bin', 'probe')}`,
        'write-path-entry': `touch ${join(entry, 'probe')}`,
        'write-state': `touch ${join(fakeHome, '.local', 'state', 'mise', 'probe')}`,
      },
      fakeHome,
      fakeEnv(),
    );
    expect(seen).toEqual({
      'list-installs': 'ok',
      'list-tool': 'ok',
      'list-version': 'ok',
      'read-backend': 'ok',
      'read-bin': 'ok',
      'read-lib': 'ok',
      'read-include': 'ok',
      'read-share': 'ok',
      'read-license': 'ok',
      'read-readme': 'ok',
      'read-changelog': 'ok',
      'run-real': 'ok',
      'run-alias': 'ok',
      'run-latest': 'ok',
      'read-alias-lib': 'ok',
      'run-tool-alias': 'ok',
      'run-lefthook': 'ok',
      'run-lefthook-alias': 'ok',
      'run-path-file': 'ok',
      'run-path-file-by-name': 'ok',
      'run-path-node': 'ok',
      'read-path-npmrc': 'denied',
      'read-path-builtin-npmrc': 'denied',
      ...Object.fromEntries(Object.keys(npmrcProbes).map((name) => [name, 'denied'])),
      'read-alias-npmrc': 'denied',
      'read-alias-builtin-npmrc': 'denied',
      'read-cargo-credentials': 'denied',
      'list-etc': 'denied',
      'read-etc-other': 'denied',
      'list-data-dir': 'denied',
      'read-downloads': 'denied',
      'read-plugin': 'denied',
      'read-age-key': 'denied',
      'list-home': 'denied',
      'write-installs': 'denied',
      'write-version': 'denied',
      'write-path-entry': 'denied',
      'write-state': 'denied',
    });
  }, 120_000);

  it("keeps the profile's read lists within what Claude Code prints, however many versions and aliases each tool has", async () => {
    const git = createGit();
    const gateRun = await createGateSandbox({
      home: fakeHome,
      dataDir: join(fakeHome, 'Library', 'Application Support', '10db'),
      loginConfigDir: null,
      gitDirs: (path) => git.gitDirs(path),
      tmpRoot: join(root, 't'),
      filesRoot: join(root, 'r'),
      runtime: resolveSandboxRuntime(),
      log: silentLogger,
    }).forRun({
      project: { repoPath: checkout, sandboxLoopback: false },
      command: 'true',
      env: fakeEnv(),
      rules: [],
      checkouts: [checkout],
    });
    try {
      const settingsFile = gateRun.args[gateRun.args.indexOf('--settings') + 1] ?? '';
      const { filesystem } = SettingsFile.parse(JSON.parse(readFileSync(settingsFile, 'utf8')));
      expect(filesystem.denyRead.length, filesystem.denyRead.join('\n')).toBeLessThanOrEqual(
        PRINTED_ENTRIES,
      );
      expect(filesystem.allowRead.length, filesystem.allowRead.join('\n')).toBeLessThanOrEqual(
        PRINTED_ENTRIES,
      );
      expect(filesystem.allowWrite.length, filesystem.allowWrite.join('\n')).toBeLessThanOrEqual(
        PRINTED_ENTRIES,
      );
      expect(filesystem.denyWrite.length, filesystem.denyWrite.join('\n')).toBeLessThanOrEqual(
        PRINTED_ENTRIES,
      );
      expect(
        filesystem.denyRead.filter((path) => path.includes('/latest/')),
        'denies spelled through an alias',
      ).toEqual([]);
      // No grant reaches these, so the profile lists none of them: the probes above find them closed
      // by the `/` deny alone.
      const mise = join(fakeHome, '.local', 'share', 'mise');
      for (const secret of [
        ...NODE_VERSIONS.map((name) => join(mise, 'installs', 'node', name, 'etc', 'npmrc')),
        join(fakeHome, '.local', 'bin', 'nodejs', '1.0.0', 'etc', 'npmrc'),
        join(fakeHome, '.config', 'mise', 'age.txt'),
        join(fakeHome, '.cargo', 'credentials.toml'),
      ])
        expect(filesystem.denyRead).not.toContain(secret);
    } finally {
      await gateRun.dispose();
    }
  }, 60_000);

  it('opens a version installed after the profile is built as the earlier ones open, its etc, lib and npmrcs closed', async () => {
    const mise = join(fakeHome, '.local', 'share', 'mise');
    const late = join(mise, 'installs', 'node', '2.0.0');
    const started = join(checkout, 'started');
    const go = join(checkout, 'go');
    // The command starts under the profile built before the version exists, says so, and waits for
    // the host to install the version before it probes.
    const prelude = `: > ${started}; n=0; while [ ! -e ${go} ] && [ $n -lt 600 ]; do sleep 0.1; n=$((n+1)); done`;
    const running = probe(
      {
        'list-tool': `ls ${join(mise, 'installs', 'node')}`,
        'read-late-npmrc': `cat ${join(late, 'etc', 'npmrc')}`,
        'read-late-etc-other': `cat ${join(late, 'etc', 'other')}`,
        'read-late-bin': `cat ${join(late, 'bin', 'node')}`,
        'read-late-license': `cat ${join(late, 'LICENSE')}`,
        'list-late': `ls ${late}`,
        'read-late-lib': `cat ${join(late, 'lib', 'x.js')}`,
        'read-late-builtin-npmrc': `cat ${join(late, 'lib', 'node_modules', 'npm', 'npmrc')}`,
        'read-late-LIB-npmrc': `cat ${join(late, 'LIB', 'node_modules', 'npm', 'npmrc')}`,
        'read-late-ETC-npmrc': `cat ${join(late, 'ETC', 'npmrc')}`,
        'read-early-bin': `cat ${join(mise, 'installs', 'node', '1.0.0', 'bin', 'node')}`,
      },
      fakeHome,
      fakeEnv(),
      prelude,
    );
    const deadline = Date.now() + 60_000;
    while (!existsSync(started) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(existsSync(started)).toBe(true);
    for (const [rel, text] of [
      [join(late, 'bin', 'node'), '#!/bin/sh\n'],
      [join(late, 'etc', 'npmrc'), `//registry.example/:_authToken=${token}\n`],
      [join(late, 'etc', 'other'), `other-${token}\n`],
      [join(late, 'LICENSE'), 'x'],
      [join(late, 'lib', 'x.js'), `lib-${token}\n`],
      [join(late, 'lib', 'node_modules', 'npm', 'npmrc'), `builtin-${token}\n`],
    ] as const) {
      mkdirSync(join(rel, '..'), { recursive: true });
      writeFileSync(rel, text);
    }
    writeFileSync(go, '');
    // Its entries open by the version patterns, which match no `etc` or `lib` in any case; its `lib`
    // waits for a profile built after it, which grants it by name and denies its npmrc.
    expect(await running).toEqual({
      'list-tool': 'ok',
      'read-late-npmrc': 'denied',
      'read-late-etc-other': 'denied',
      'read-late-bin': 'ok',
      'read-late-license': 'ok',
      'list-late': 'ok',
      'read-late-lib': 'denied',
      'read-late-builtin-npmrc': 'denied',
      'read-late-LIB-npmrc': 'denied',
      'read-late-ETC-npmrc': 'denied',
      'read-early-bin': 'ok',
    });
  }, 150_000);

  it.skipIf(onPath('mise') === null)(
    "keeps a lane's read lists over the builder's real home within what Claude Code prints",
    async () => {
      const git = createGit();
      const env = Object.fromEntries(
        Object.entries(process.env).filter(
          (pair): pair is [string, string] => TOOLCHAIN_ENV.test(pair[0]) && pair[1] !== undefined,
        ),
      );
      const session = await createLaneSandbox({
        home: homedir(),
        dataDir: join(root, 'data'),
        loginConfigDir: null,
        tmpRoot: join(root, 't'),
        filesRoot: join(root, 'r'),
        gitDirs: (path) => git.gitDirs(path),
        runtime: resolveSandboxRuntime(),
        worktreeRoot: join(root, 'worktrees'),
      }).forSession({
        project: {
          id: mintId('Project'),
          repoPath: checkout,
          sandboxLoopback: false,
          gateCommand: 'make gate',
        },
        env,
        rules: [],
        provider: Provider.Claude,
        resumeProviderSessionId: null,
        configDir: join(homedir(), '.claude'),
        // Every worktree of this repo, as a lane on it sees them: each is another checkout it may not write.
        checkouts: [
          checkout,
          REPO_ROOT,
          ...(await git.listWorktrees(REPO_ROOT)).map((entry) => entry.path),
        ],
        mcpServers: {},
      });
      try {
        const { allowRead, allowWrite, denyRead, denyWrite } = session.spec.settings.filesystem;
        expect(allowRead.length, allowRead.join('\n')).toBeLessThanOrEqual(PRINTED_ENTRIES);
        expect(allowWrite.length, allowWrite.join('\n')).toBeLessThanOrEqual(PRINTED_ENTRIES);
        expect(denyRead.length, denyRead.join('\n')).toBeLessThanOrEqual(PRINTED_ENTRIES);
        expect(denyWrite.length, denyWrite.join('\n')).toBeLessThanOrEqual(PRINTED_ENTRIES);
      } finally {
        await session.dispose();
      }
    },
    60_000,
  );

  it.skipIf(onPath('mise') === null)(
    "resolves the builder's mise installs, and runs node through mise's shim, with no error or warning",
    async () => {
      const shim = existsSync(NODE_SHIM) ? ` && ${NODE_SHIM} --version` : '';
      const result = await run(`mise ls${shim}`, homedir(), {
        ...(process.env as Record<string, string>),
      });
      expect(result.exitCode, result.tail).toBe(0);
      expect(result.tail).not.toMatch(FORBIDDEN);
    },
    120_000,
  );

  it.skipIf(onPath('mise') === null || RUSTUP_RUST === null)(
    "resolves a rust that mise links to the builder's rustup, with cargo's caches in the temp dir",
    async () => {
      const version = RUSTUP_RUST ?? '';
      const result = await run(
        `mise x 'rust[profile=minimal]@${version}' -- cargo --version && test -L "$CARGO_HOME/bin" && mise x 'rust[profile=minimal]@${version}' -- sh -c 'test "$CARGO_HOME" != "$HOME/.cargo"'`,
        homedir(),
        { ...(process.env as Record<string, string>) },
      );
      expect(result.exitCode, result.tail).toBe(0);
      expect(result.tail).toMatch(/^cargo \d+\.\d+\.\d+/m);
      expect(result.tail).not.toMatch(FORBIDDEN);
      expect(
        lstatSync(
          join(homedir(), '.local', 'share', 'mise', 'installs', 'rust', version),
        ).isSymbolicLink(),
      ).toBe(true);
    },
    120_000,
  );

  it.skipIf(!xcodeToolsInstalled())(
    "runs Apple's xcrun shims (git and make) with no error",
    async () => {
      const result = await run(
        '/usr/bin/git --version && /usr/bin/make --version && git -C . status --short',
        homedir(),
        { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: homedir() },
      );
      expect(result.exitCode, result.tail).toBe(0);
      expect(result.tail).toContain('git version');
      expect(result.tail).not.toMatch(FORBIDDEN);
    },
    120_000,
  );
});
