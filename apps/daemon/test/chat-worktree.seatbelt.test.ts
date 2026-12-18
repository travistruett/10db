import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { mintId, Provider } from '@10db/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { projectAtCheckout } from '../src/delivery';
import { createGit } from '../src/git';
import { resolveSandboxRuntime } from '../src/paths';
import {
  createLaneSandbox,
  OpenReadsScope,
  type LaneSandbox,
  type LaneSession,
} from '../src/sandbox';
import { srtSettings } from '../src/sandbox/srt-settings';
import { createTempRepo, isolatedGitEnv, type TempDir } from './fixtures';

/**
 * A session on its own branch under the real sandbox: srt and Seatbelt, with the profile
 * `forSession(projectAtCheckout(project, worktree))` gives it. It writes its worktree and is refused in the
 * builder's checkout and in another task's worktree. Runs in `make gate` on macOS; skipped on Linux, which
 * has no Seatbelt, and inside a sandbox, where Seatbelt can't nest (`TENDB_SANDBOX=1`).
 */
const SEATBELT = process.platform === 'darwin' && process.env['TENDB_SANDBOX'] !== '1';

type SessionProject = Parameters<LaneSandbox['forSession']>[0]['project'];

/**
 * Runs `command` in `cwd` under the session's profile, in real srt and Seatbelt: "ok" when it exits 0, else
 * "denied". Claude Code opens its working directory for writing itself; the profile's denials close the rest.
 * The refused rows and their controls pass a write root wider than a real lane's on purpose, so that only
 * the deny list can refuse them.
 */
function probeUnder(
  root: string,
  command: string,
  using: LaneSession,
  cwd: string,
): 'ok' | 'denied' {
  const settings = join(root, `settings-${String(Date.now())}-${String(Math.random())}.json`);
  const profile = srtSettings(using.spec.settings);
  writeFileSync(
    settings,
    JSON.stringify({
      ...profile,
      filesystem: {
        ...profile.filesystem,
        allowWrite: [...profile.filesystem.allowWrite, cwd],
      },
    }),
  );
  const runtime = resolveSandboxRuntime();
  const ran = spawnSync(runtime.node, [runtime.cli, '--settings', settings, '-c', command], {
    cwd,
    env: { ...isolatedGitEnv(), ...using.commandEnv, CLAUDE_CODE_TMPDIR: using.tmpDir },
    encoding: 'utf8',
    timeout: 30_000,
  });
  rmSync(settings, { force: true });
  return ran.status === 0 ? 'ok' : 'denied';
}

describe.skipIf(!SEATBELT)('a session on its own branch (Seatbelt)', () => {
  let root: string;
  let main: TempDir;
  let checkout: string;
  let worktree: string;
  /** Another task's worktree of the same project: the session's profile knows it and still keeps it closed. */
  let otherWorktree: string;
  let session: LaneSession;
  /** The control: the same session rooted at the checkout, as a session that never moved is. */
  let atCheckout: LaneSession;

  beforeAll(async () => {
    root = realpathSync(mkdtempSync('/tmp/sbc-'));
    for (const dir of ['t', 'r', 'home', 'w']) mkdirSync(join(root, dir));
    main = createTempRepo();
    checkout = realpathSync(main.path);
    worktree = join(root, 'w', 'own');
    execFileSync('git', ['-C', checkout, 'worktree', 'add', '-q', '-b', 'chat-branch', worktree], {
      env: isolatedGitEnv(),
      stdio: 'pipe',
    });
    otherWorktree = join(root, 'w', 'other-task');
    execFileSync(
      'git',
      ['-C', checkout, 'worktree', 'add', '-q', '-b', 'other-task-branch', otherWorktree],
      { env: isolatedGitEnv(), stdio: 'pipe' },
    );
    const git = createGit();
    const sandbox = createLaneSandbox({
      home: join(root, 'home'),
      dataDir: join(root, 'home', 'Library', 'Application Support', '10db'),
      loginConfigDir: null,
      gitDirs: (path) => git.gitDirs(path),
      tmpRoot: join(root, 't'),
      filesRoot: join(root, 'r'),
      runtime: resolveSandboxRuntime(),
      worktreeRoot: join(root, 'w'),
    });
    const input = (project: SessionProject) => ({
      project,
      env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin', HOME: join(root, 'home') },
      rules: [],
      provider: Provider.Claude,
      resumeProviderSessionId: null,
      configDir: join(root, 'home', '.claude'),
      // Every checkout 10db knows: the builder's, this session's own worktree and another task's.
      checkouts: [checkout, worktree, otherWorktree],
      mcpServers: {},
      readOnly: false,
    });
    const project = {
      id: mintId('Project'),
      repoPath: checkout,
      sandboxLoopback: false,
      gateCommand: 'make gate',
    };
    session = await sandbox.forSession(input(projectAtCheckout(project, worktree)));
    atCheckout = await sandbox.forSession(input(project));
  }, 60_000);

  afterAll(async () => {
    await session.dispose();
    await atCheckout.dispose();
    main.cleanup();
    rmSync(root, { recursive: true, force: true });
  });

  const probe = (command: string, using: LaneSession = session, cwd: string = worktree) =>
    probeUnder(root, command, using, cwd);

  it('writes its worktree, and is refused in the builder’s checkout and another task’s worktree', () => {
    expect({
      // The control: rooted at the checkout, the same command writes it.
      'control-checkout': probe(`echo x > '${checkout}/c.txt'`, atCheckout, checkout),
      'write-worktree': probe('echo x > a.txt'),
      // The refused rows run from a cwd that is itself writable and covers the target, so only the
      // profile's denials can refuse them, never a path that was never opened for writing.
      'write-checkout': probe(`echo x > '${checkout}/b.txt'`, session, checkout),
      'new-dir-checkout': probe(`mkdir -p '${checkout}/newdir'`, session, checkout),
      'control-root': probe(`echo x > '${root}/ctl.txt'`, session, root),
      'write-other-worktree': probe(`echo x > '${otherWorktree}/d.txt'`, session, root),
      'new-dir-other-worktree': probe(`mkdir -p '${otherWorktree}/newdir'`, session, root),
    }).toEqual({
      'control-checkout': 'ok',
      'write-worktree': 'ok',
      'write-checkout': 'denied',
      'new-dir-checkout': 'denied',
      'control-root': 'ok',
      'write-other-worktree': 'denied',
      'new-dir-other-worktree': 'denied',
    });
  }, 120_000);
});

describe.skipIf(!SEATBELT)('an attended chat reads the Mac but secrets (Seatbelt)', () => {
  let root: string;
  let own: TempDir;
  let sibling: TempDir;
  let session: LaneSession;
  let control: LaneSession;
  let unlistable: LaneSession;
  let cloud: LaneSession;
  let blocked: string;
  let sandbox: LaneSandbox;
  const at = (...parts: string[]): string => join(root, ...parts);

  beforeAll(async () => {
    root = realpathSync(mkdtempSync('/tmp/sbo-'));
    for (const dir of [
      't',
      'r',
      'home',
      'outside',
      'unregistered',
      'dotfiles',
      'home/.ssh',
      'home/Library',
      'home/Library/Mobile Documents/proj',
    ])
      mkdirSync(at(dir), { recursive: true });
    own = createTempRepo();
    sibling = createTempRepo();
    writeFileSync(join(own.path, '.env'), 'SECRET=1');
    writeFileSync(join(own.path, '.env.example'), 'SECRET=');
    writeFileSync(join(sibling.path, '.env'), 'SECRET=2');
    writeFileSync(at('outside', 'secret.txt'), 'linked secret');
    symlinkSync(at('outside', 'secret.txt'), join(sibling.path, '.env.local'));
    writeFileSync(at('unregistered', '.env'), 'SECRET=3');
    writeFileSync(at('unregistered', '.dev.vars'), 'SECRET=4');
    writeFileSync(at('unregistered', 'notes.txt'), 'plain');
    writeFileSync(at('home', '.ssh', 'id_ed25519'), 'key');
    writeFileSync(at('home', '.zsh_history'), 'history');
    // A dotfiles repo's link: Seatbelt matches the target, so the target is denied too.
    writeFileSync(at('dotfiles', 'zshrc'), 'export TOKEN=1');
    symlinkSync(at('dotfiles', 'zshrc'), at('home', '.zshrc'));
    writeFileSync(at('home', 'Library', 'x'), 'app data');
    blocked = join(sibling.path, 'unreadable');
    const git = createGit();
    sandbox = createLaneSandbox({
      home: at('home'),
      dataDir: at('home', 'Library', 'Application Support', '10db'),
      loginConfigDir: null,
      gitDirs: (path) => git.gitDirs(path),
      tmpRoot: at('t'),
      filesRoot: at('r'),
      runtime: resolveSandboxRuntime(),
      worktreeRoot: at('w'),
    });
    const checkout = realpathSync(own.path);
    const siblingPath = realpathSync(sibling.path);
    const input = (withReads: boolean) => ({
      project: {
        id: mintId('Project'),
        repoPath: checkout,
        sandboxLoopback: false,
        gateCommand: 'make gate',
      },
      env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin', HOME: at('home') },
      // A stored Read rule over the sibling's folder: the file name denies still hold.
      rules: [{ toolName: 'Read', pattern: siblingPath }],
      provider: Provider.Claude,
      resumeProviderSessionId: null,
      configDir: at('home', '.claude'),
      checkouts: [checkout, siblingPath],
      mcpServers: {},
      readOnly: false,
      ...(withReads
        ? { openReads: { scope: OpenReadsScope.Machine, projects: [checkout, siblingPath] } }
        : {}),
    });
    session = await sandbox.forSession(input(true));
    control = await sandbox.forSession(input(false));
    // A project in iCloud Drive lies under the closed ~/Library: its files stay readable to the file tools.
    const inCloud = input(true);
    cloud = await sandbox.forSession({
      ...inCloud,
      checkouts: [...inCloud.checkouts, at('home', 'Library', 'Mobile Documents', 'proj')],
    });
    // A store made after the session started stays closed: its path is denied before it exists.
    mkdirSync(at('home', '.aws'));
    writeFileSync(at('home', '.aws', 'credentials'), 'key');
    mkdirSync(blocked);
    chmodSync(blocked, 0o000);
    unlistable = await sandbox.forSession(input(true));
    chmodSync(blocked, 0o755);
  }, 120_000);

  afterAll(async () => {
    await session.dispose();
    await control.dispose();
    await unlistable.dispose();
    await cloud.dispose();
    chmodSync(blocked, 0o755);
    own.cleanup();
    sibling.cleanup();
    rmSync(root, { recursive: true, force: true });
  });

  const probe = (command: string, using: LaneSession = session): 'ok' | 'denied' =>
    probeUnder(root, command, using, realpathSync(own.path));

  it('reads an unlisted folder but no secret, and writes only its checkout', () => {
    const cat = (path: string): 'ok' | 'denied' => probe(`cat '${path}'`);
    expect({
      plain: cat(at('unregistered', 'notes.txt')),
      template: cat(join(own.path, '.env.example')),
      ownEnv: cat(join(own.path, '.env')),
      siblingEnv: cat(join(sibling.path, '.env')),
      siblingLink: cat(join(sibling.path, '.env.local')),
      linkTarget: cat(at('outside', 'secret.txt')),
      unlistedEnv: cat(at('unregistered', '.env')),
      unlistedDevVars: cat(at('unregistered', '.dev.vars')),
      key: cat(at('home', '.ssh', 'id_ed25519')),
      history: cat(at('home', '.zsh_history')),
      rcLink: cat(at('home', '.zshrc')),
      rcTarget: cat(at('dotfiles', 'zshrc')),
      laterStore: cat(at('home', '.aws', 'credentials')),
      appData: cat(at('home', 'Library', 'x')),
      writeOutside: probe(`echo x > '${at('unregistered', 'w.txt')}'`),
      control: probe(`cat '${at('unregistered', 'notes.txt')}'`, control),
    }).toEqual({
      plain: 'ok',
      template: 'ok',
      ownEnv: 'denied',
      siblingEnv: 'denied',
      siblingLink: 'denied',
      linkTarget: 'denied',
      unlistedEnv: 'denied',
      unlistedDevVars: 'denied',
      key: 'denied',
      history: 'denied',
      rcLink: 'denied',
      rcTarget: 'denied',
      laterStore: 'denied',
      appData: 'denied',
      writeOutside: 'denied',
      control: 'denied',
    });
  }, 180_000);

  it('keeps the way to a project under a closed region open to the file tools', () => {
    const library = `Read(/${at('home', 'Library')}/**)`;
    expect(session.spec.disallowedTools).toContain(library);
    expect(cloud.spec.disallowedTools).not.toContain(library);
  });

  it('runs on the closed profile, naming the folder, when a project folder cannot be listed', () => {
    expect(unlistable.openReads).toBeNull();
    expect(unlistable.openReadsClosed).toContain('unreadable');
    expect(unlistable.spec.closedSettings).toBeNull();
  });
});
