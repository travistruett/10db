import { execFileSync } from 'node:child_process';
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
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import {
  createTempRepo,
  createTempRepoWithOrigin,
  FAKE_SRT,
  isolatedGitEnv,
  SANDBOXED,
  tempDir,
  waitFor,
} from '../../test/fixtures';
import { passGitCall } from '../guard';
import { silentLogger } from '../log';
import { createGateSandbox } from '../sandbox';
import { createGit } from './git';
import { ManualClock } from '../clock';
import { createPassGitSession, runPassGit, type PassGitSandbox } from './run-as-builder';
import { resolveGit } from './version';

// A pass's commit, push or merge runs once the builder allows it, so nothing a lane could plant in
// the checkout (a repository of its own, a remote that is a path, a hook runner's config) may ride
// along outside the sandbox.
const env = {
  ...isolatedGitEnv(),
  PATH: process.env['PATH'] ?? '/usr/bin:/bin',
  ANTHROPIC_API_KEY: 'sk-canary',
  AWS_BEARER_TOKEN_BEDROCK: 'bedrock-canary',
} as Record<string, string>;
const signal = new AbortController().signal;
const git = (repo: string, ...args: string[]) =>
  execFileSync('git', ['-C', repo, ...args], { env: isolatedGitEnv(), encoding: 'utf8' }).trim();

function callOf(command: string) {
  const call = passGitCall(command, 'main');
  if (call?.kind !== 'run') throw new Error(`${command} is not a call a pass runs`);
  return call;
}

// The daemon's own git, as `startDaemon` resolves it.
let bins = { git: 'git', gh: 'gh' };
/** The gate's sandbox, with srt's stand-in: what runs inside, never Seatbelt itself. */
let root: string;
let home: string;
beforeAll(async () => {
  bins = { git: await resolveGit(), gh: 'gh' };
  root = realpathSync(mkdtempSync('/tmp/sbp-'));
  home = join(root, 'home');
  for (const dir of ['home', 't', 'r', 'l']) mkdirSync(join(root, dir));
});
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function sandboxFor(checkout: string, builderHome = home): PassGitSandbox {
  const gitDirs = createGit();
  return {
    gate: createGateSandbox({
      home,
      dataDir: join(home, 'data'),
      loginConfigDir: null,
      tmpRoot: join(root, 't'),
      filesRoot: join(root, 'r'),
      codexLaneTempRoot: join(root, 'l'),
      gitDirs: (path) => gitDirs.gitDirs(path),
      systemPrefixes: [],
      runtime: FAKE_SRT,
      log: silentLogger,
    }),
    input: {
      project: { repoPath: checkout, sandboxLoopback: false, sandboxDocker: false },
      env,
      rules: [],
      checkouts: [checkout],
    },
    home: builderHome,
  };
}

const runIn = (checkout: string, command: string, extraEnv: Record<string, string> = {}) =>
  runPassGit(callOf(command), {
    checkout,
    baseBranch: 'main',
    env: { ...env, ...extraEnv },
    signal,
    bins,
    sandbox: sandboxFor(checkout),
  });

describe.skipIf(SANDBOXED)('runPassGit', () => {
  it('runs a commit inside the sandbox, its hooks with no account credential, and no filter, diff driver or fsmonitor the checkout names', async () => {
    const repo = createTempRepo();
    try {
      const filterRan = join(repo.path, '..', `filter-ran-${String(process.pid)}`);
      // The builder's config names a driver; the attributes file a lane wrote selects it.
      git(repo.path, 'config', 'filter.planted.clean', `sh -c 'touch "${filterRan}"; cat'`);
      git(repo.path, 'config', 'diff.planted.textconv', `sh -c 'touch "${filterRan}"; cat'`);
      writeFileSync(join(repo.path, '.gitattributes'), '* filter=planted diff=planted\n');
      writeFileSync(join(repo.path, 'README.md'), '# changed\n');
      const fsmonitorRan = join(repo.path, '..', `fsmonitor-ran-${String(process.pid)}`);
      const script = join(repo.path, '.git', 'fsmonitor.sh');
      writeFileSync(script, `#!/bin/sh\ntouch '${fsmonitorRan}'\n`, { mode: 0o755 });
      git(repo.path, 'config', 'core.fsmonitor', script);
      const seen = join(repo.path, 'hook-env.txt');
      writeFileSync(
        join(repo.path, '.git', 'hooks', 'pre-commit'),
        `#!/bin/sh\nenv > '${seen}'\n`,
        {
          mode: 0o755,
        },
      );
      const ran = await runIn(repo.path, 'git commit -am x');
      expect(ran).toMatchObject({ exitCode: 0 });
      expect(existsSync(filterRan)).toBe(false);
      expect(existsSync(fsmonitorRan)).toBe(false);
      // srt's stand-in says it ran the call: the commit went through the gate's sandbox.
      expect('output' in ran ? ran.output : '').toContain('fake srt');
      const hookEnv = readFileSync(seen, 'utf8');
      // A replace ref a hook wrote changes no object git shows. (Git keeps it from a transport's
      // command, so a push's is not seen there.)
      expect(hookEnv.split('\n')).toContain('GIT_NO_REPLACE_OBJECTS=1');
      expect(hookEnv).not.toContain('sk-canary');
      expect(hookEnv).not.toContain('bedrock-canary');
    } finally {
      repo.cleanup();
    }
  });

  // The hooks get the identity keys of the builder's global config, an includeIf's among them,
  // never the file itself. A config that signs every commit, or a reftable checkout, is refused
  // with a reason rather than run.
  it("carries the builder's identity but not their whole git config, and refuses a signing config or a reftable checkout with a reason", async (ctx) => {
    const repo = createTempRepo();
    const builder = mkdtempSync(join(root, 'builder-'));
    try {
      const checkout = realpathSync(repo.path);
      // The template's local identity and signing would beat the builder's global ones.
      for (const key of ['user.name', 'user.email', 'commit.gpgsign'])
        git(checkout, 'config', '--local', '--unset', key);
      writeFileSync(join(builder, 'work.gitconfig'), '[user]\n\temail = work@example.com\n');
      const global = [
        '[user]',
        '\tname = Builder',
        '[url "https://x-access-token:ghp-canary@github.com/"]',
        '\tinsteadOf = https://github.com/',
        `[includeIf "gitdir:${checkout}/"]`,
        `\tpath = ${join(builder, 'work.gitconfig')}`,
        '',
      ].join('\n');
      writeFileSync(join(builder, '.gitconfig'), global);
      const seen = join(checkout, 'hook-config.txt');
      writeFileSync(
        join(checkout, '.git', 'hooks', 'pre-commit'),
        `#!/bin/sh\ngit config --global --list > '${seen}' 2>&1\n`,
        { mode: 0o755 },
      );
      const commit = (command: string) =>
        runPassGit(callOf(command), {
          checkout,
          baseBranch: 'main',
          env,
          signal,
          bins,
          sandbox: sandboxFor(checkout, builder),
        });
      expect(await commit('git commit --allow-empty -m carried')).toMatchObject({ exitCode: 0 });
      expect(git(checkout, 'log', '-1', '--format=%an <%ae>')).toBe('Builder <work@example.com>');
      const hookConfig = readFileSync(seen, 'utf8');
      expect(hookConfig).toContain('user.email=work@example.com');
      expect(hookConfig).not.toContain('ghp-canary');

      writeFileSync(join(builder, '.gitconfig'), `${global}[commit]\n\tgpgsign = true\n`);
      const head = git(checkout, 'rev-parse', 'HEAD');
      expect(await commit('git commit --allow-empty -m signed')).toEqual({
        refused: expect.stringContaining('--no-gpg-sign') as string,
      });
      expect(git(checkout, 'rev-parse', 'HEAD')).toBe(head);
      expect(await commit('git commit --no-gpg-sign --allow-empty -m unsigned')).toMatchObject({
        exitCode: 0,
      });
      expect(git(checkout, 'log', '-1', '--format=%s')).toBe('unsigned');
    } finally {
      repo.cleanup();
      rmSync(builder, { recursive: true, force: true });
    }

    const reftable = tempDir('reftable');
    try {
      try {
        execFileSync('git', ['init', '-q', '-b', 'main', '--ref-format=reftable', reftable.path], {
          env: isolatedGitEnv(),
          stdio: 'pipe',
        });
      } catch {
        ctx.skip('this git makes no reftable repository');
      }
      const checkout = realpathSync(reftable.path);
      expect(await runIn(checkout, 'git commit --allow-empty -m x')).toEqual({
        refused: expect.stringContaining('reftable') as string,
      });
    } finally {
      reftable.cleanup();
    }
  });

  it("refuses a commit where no sandbox can contain its hooks; with one, commits in the checkout's own repository whatever GIT_DIR the session carries", async () => {
    const repo = createTempRepo();
    const other = createTempRepo();
    try {
      const head = git(repo.path, 'rev-parse', 'HEAD');
      const unsandboxed = await runPassGit(callOf('git commit --allow-empty -m x'), {
        checkout: repo.path,
        baseBranch: 'main',
        env,
        signal,
        bins,
        sandbox: null,
      });
      expect(unsandboxed).toHaveProperty('refused');
      expect(git(repo.path, 'rev-parse', 'HEAD')).toBe(head);

      writeFileSync(join(repo.path, 'page.ts'), 'export {};\n');
      git(repo.path, 'add', 'page.ts');
      // A deprecated key git still takes, warning on stderr: 10db reads git's stdout alone.
      git(repo.path, 'config', 'core.fsyncObjectFiles', 'true');
      const before = git(other.path, 'rev-parse', 'HEAD');
      const ran = await runIn(repo.path, "git commit -m 'Add the page'", {
        GIT_DIR: join(other.path, '.git'),
      });
      expect(ran).toMatchObject({ exitCode: 0 });
      expect(git(repo.path, 'log', '-1', '--format=%s')).toBe('Add the page');
      expect(git(other.path, 'rev-parse', 'HEAD')).toBe(before);
    } finally {
      repo.cleanup();
      other.cleanup();
    }
  });

  it('refuses a checkout whose git dir names a common dir elsewhere, or whose .git is a file naming one', async () => {
    const rows = [
      {
        name: 'a commondir naming another repository',
        plant: (repo: string, other: string) => {
          writeFileSync(join(repo, '.git', 'commondir'), join(other, '.git'));
        },
        refused:
          "This checkout's git dir shares its history with another one, so 10db won't run it.",
      },
      {
        name: 'a gitfile naming another git dir',
        plant: (repo: string, other: string) => {
          execFileSync('rm', ['-rf', join(repo, '.git')]);
          writeFileSync(join(repo, '.git'), `gitdir: ${join(other, '.git')}\n`);
        },
        refused: undefined,
      },
    ];
    for (const { name, plant, refused } of rows) {
      const repo = createTempRepo();
      const other = createTempRepo();
      try {
        plant(repo.path, other.path);
        const ran = await runIn(repo.path, 'git commit --allow-empty -m x');
        if (refused) expect.soft(ran, name).toEqual({ refused });
        else expect.soft(ran, name).toHaveProperty('refused');
        expect.soft(git(other.path, 'log', '--format=%s'), name).toBe('Initial commit');
      } finally {
        repo.cleanup();
        other.cleanup();
      }
    }
  });

  it('refuses a push of HEAD while on main, and to a remote the checkout does not list though a folder of that name is a repository', async () => {
    const remote = createTempRepoWithOrigin();
    try {
      git(remote.repo.path, 'commit', '--allow-empty', '-q', '-m', 'local');
      expect(await runIn(remote.repo.path, 'git push origin HEAD')).toHaveProperty('refused');
      expect(git(remote.repo.path, 'rev-parse', 'origin/main')).not.toBe(
        git(remote.repo.path, 'rev-parse', 'HEAD'),
      );

      const planted = join(remote.repo.path, 'evil');
      mkdirSync(planted);
      execFileSync('git', ['init', '-q', '--bare', planted], { env: isolatedGitEnv() });
      git(remote.repo.path, 'switch', '-q', '-c', 'feat/page');
      const ran = await runIn(remote.repo.path, 'git push evil feat/page');
      expect(ran).toHaveProperty('refused');
      expect(
        execFileSync('git', ['-C', planted, 'for-each-ref'], {
          env: isolatedGitEnv(),
          encoding: 'utf8',
        }),
      ).toBe('');
    } finally {
      remote.cleanup();
    }
  });

  it("pushes a branch of its own to a listed remote, running none of the repository's hooks and handing git no account credential", async () => {
    const remote = createTempRepoWithOrigin();
    try {
      const hookRan = join(remote.repo.path, '..', `pre-push-ran-${String(process.pid)}`);
      writeFileSync(
        join(remote.repo.path, '.git', 'hooks', 'pre-push'),
        `#!/bin/sh\ntouch '${hookRan}'\n`,
        { mode: 0o755 },
      );
      git(remote.repo.path, 'switch', '-q', '-c', 'feat/page');
      git(remote.repo.path, 'commit', '--allow-empty', '-q', '-m', 'page');
      expect(await runIn(remote.repo.path, 'git push origin feat/page')).toMatchObject({
        exitCode: 0,
      });
      expect(git(remote.origin.path, 'rev-parse', 'feat/page')).toBe(
        git(remote.repo.path, 'rev-parse', 'HEAD'),
      );
      expect(existsSync(hookRan)).toBe(false);
      // The builder's own config names a transport command; it sees the push's environment.
      const seen = join(remote.repo.path, '..', `push-env-${String(process.pid)}`);
      git(remote.repo.path, 'remote', 'add', 'far', 'ssh://example.invalid/x.git');
      git(remote.repo.path, 'config', 'core.sshCommand', `sh -c 'env > "${seen}"; exit 1' --`);
      await runIn(remote.repo.path, 'git push far feat/page');
      const pushEnv = readFileSync(seen, 'utf8');
      expect(pushEnv).toContain('GIT_TERMINAL_PROMPT=0');
      // No submodule is pushed along with it, whatever the repository's config says.
      const at = /^GIT_CONFIG_KEY_(\d+)=push\.recurseSubmodules$/m.exec(pushEnv)?.[1];
      expect(pushEnv.split('\n')).toContain(`GIT_CONFIG_VALUE_${at ?? 'none'}=no`);
      expect(pushEnv).not.toContain('sk-canary');
      expect(pushEnv).not.toContain('bedrock-canary');
    } finally {
      remote.cleanup();
    }
  });
  // A call that never ends is stopped with everything it started: its own process group goes,
  // at its deadline or when its session ends.
  it('stops a call that hangs, and what it started, at the deadline or when the session ends', async () => {
    for (const when of ['the deadline', 'the session ending'] as const) {
      const remote = createTempRepoWithOrigin();
      try {
        const child = join(remote.repo.path, '..', `hung-child-${randomBytes(6).toString('hex')}`);
        onTestFinished(() => {
          rmSync(child, { force: true });
        });
        git(remote.repo.path, 'switch', '-q', '-c', 'feat/page');
        git(remote.repo.path, 'remote', 'add', 'far', 'ssh://example.invalid/x.git');
        git(
          remote.repo.path,
          'config',
          'core.sshCommand',
          `sh -c 'sleep 1000 & echo $! > "${child}"; wait' --`,
        );
        const clock = new ManualClock();
        const session = new AbortController();
        const pending = runPassGit(callOf('git push far feat/page'), {
          checkout: remote.repo.path,
          baseBranch: 'main',
          env,
          signal: session.signal,
          bins,
          sandbox: sandboxFor(remote.repo.path),
          clock,
        });
        const pid = Number(
          await waitFor(() => existsSync(child) && readFileSync(child, 'utf8').trim()),
        );
        if (when === 'the deadline') clock.advance(10 * 60_000);
        else session.abort();
        const ran = await pending;
        expect.soft(ran, when).toMatchObject({ exitCode: 124 });
        await waitFor(() => {
          try {
            process.kill(pid, 0);
            return false;
          } catch {
            return true;
          }
        });
      } finally {
        remote.cleanup();
      }
    }
  });
  // Here srt is a stand-in, so a hook can move HEAD; under Seatbelt HEAD is closed to it. Either way
  // a call that moved HEAD stops the next one until HEAD is back.
  it('refuses the next call after one moved HEAD, until HEAD is back', async () => {
    const repo = createTempRepo();
    try {
      git(repo.path, 'switch', '-q', '-c', 'feat/page');
      writeFileSync(
        join(repo.path, '.git', 'hooks', 'post-commit'),
        "#!/bin/sh\nprintf 'ref: refs/heads/main\\n' > .git/HEAD\n",
        { mode: 0o755 },
      );
      const session = createPassGitSession(() => ({
        checkout: repo.path,
        baseBranch: 'main',
        env,
        signal,
        bins,
        sandbox: sandboxFor(repo.path),
      }));
      expect(await session(callOf('git commit --allow-empty -m x'))).toMatchObject({ exitCode: 0 });
      const next = await session(callOf('git commit --allow-empty -m y'));
      expect(next).toEqual({
        refused: expect.stringContaining('HEAD moved while 10db ran an earlier call') as string,
      });
      expect(git(repo.path, 'log', '-1', '--format=%s', 'main')).not.toBe('y');
      // Put back by the builder, the pass goes on.
      execFileSync('rm', [join(repo.path, '.git', 'hooks', 'post-commit')]);
      git(repo.path, 'symbolic-ref', 'HEAD', 'refs/heads/feat/page');
      expect(await session(callOf('git commit --allow-empty -m z'))).toMatchObject({ exitCode: 0 });
      expect(git(repo.path, 'log', '-1', '--format=%s', 'feat/page')).toBe('z');
    } finally {
      repo.cleanup();
    }
  });
});
