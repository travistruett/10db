import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { InvalidError } from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDecoyRepo } from '../../test/decoy-repo';
import {
  createTempClone,
  createTempRepo,
  createTempRepoWithOrigin,
  isolatedGitEnv,
  NETWORK_ENV,
  tempDir,
  waitFor,
} from '../../test/fixtures';
import type { TempDir } from '../../test/fixtures';
import { alive } from '../../test/orphan-gate';
import { HANGING_SSH_URL, hangingSsh } from '../../test/hanging-ssh';
import {
  createGit,
  GitNetworkError,
  PushedBranchDeletion,
  SecretHandling,
  type SwitchBack,
} from './index';

const git = createGit();
let repo: TempDir;
beforeEach(() => {
  repo = createTempRepo();
});
afterEach(() => {
  repo.cleanup();
});

const write = (rel: string, text: string) => {
  writeFileSync(join(repo.path, rel), text);
};
const rawGit = (...args: string[]) =>
  execFileSync('git', ['-C', repo.path, ...args], {
    env: isolatedGitEnv(),
    stdio: ['ignore', 'pipe', 'pipe'],
  })
    .toString()
    .trim();
const commitCount = () => Number(rawGit('rev-list', '--count', 'HEAD'));
/** A new repository, for the next row of a folded table. */
const fresh = () => {
  repo.cleanup();
  repo = createTempRepo();
};

// A lane can't write refs, but a hook an approved commit starts runs where it may have: a replace
// ref it left would make the daemon's own git read another object for the one it names.
describe('replace refs', () => {
  it('reads the object a commit names, never one a replace ref puts in its place', async () => {
    write('a.txt', 'kept\n');
    rawGit('add', 'a.txt');
    rawGit('commit', '-q', '-m', 'a');
    const kept = rawGit('rev-parse', 'HEAD:a.txt');
    const planted = execFileSync('git', ['-C', repo.path, 'hash-object', '-w', '--stdin'], {
      env: isolatedGitEnv(),
      input: 'planted\n',
    })
      .toString()
      .trim();
    rawGit('replace', kept, planted);
    const read = await git.fileAt(repo.path, 'HEAD', 'a.txt', 1024);
    expect(read).toMatchObject({ kind: 'file', text: 'kept\n' });
  });
});

describe('commit', () => {
  it('commits only the named paths, returns the original commit when the same operation is retried, and takes another operation id for a new commit', async () => {
    write('a.txt', 'a');
    write('b.txt', 'b');
    const first = await git.commit({
      repo: repo.path,
      paths: ['a.txt'],
      message: 'Add a',
      opId: 'op-retry-001',
      branch: 'main',
    });
    expect(first.sha).toMatch(/^[0-9a-f]{40}$/);
    expect(first.alreadyCommitted).toBe(false);
    expect(await git.changedPaths(repo.path)).toEqual(['b.txt']);

    write('a.txt', 'changed after the first commit');
    const retry = await git.commit({
      repo: repo.path,
      paths: ['a.txt'],
      message: 'Add a',
      opId: 'op-retry-001',
      branch: 'main',
    });
    expect(retry).toEqual({ sha: first.sha, alreadyCommitted: true });
    expect(commitCount()).toBe(2);

    const second = await git.commit({
      repo: repo.path,
      paths: ['b.txt'],
      message: 'Add b',
      opId: 'op-distinct-2',
      branch: 'main',
    });
    expect(second.alreadyCommitted).toBe(false);
    expect(second.sha).not.toBe(first.sha);
  });

  it('finds a commit made before a crash, with nothing recorded about it', async () => {
    write('a.txt', 'a');
    rawGit('add', 'a.txt');
    rawGit('commit', '-q', '-m', 'Add a', '--trailer', '10db-Op: op-crash-001');
    const sha = rawGit('rev-parse', 'HEAD');
    write('a.txt', 'edited after the crash');
    const retry = await git.commit({
      repo: repo.path,
      paths: ['a.txt'],
      message: 'Add a',
      opId: 'op-crash-001',
      branch: 'main',
    });
    expect(retry).toEqual({ sha, alreadyCommitted: true });
    expect(commitCount()).toBe(2);
  });

  it('commits on a lane branch of its own, leaving the base, HEAD and the index where they were', async () => {
    mkdirSync(join(repo.path, 'src'));
    write('src/old.ts', 'old');
    rawGit('add', 'src/old.ts');
    rawGit('commit', '-q', '-m', 'Add old');
    const base = rawGit('rev-parse', 'HEAD');
    write('a.txt', 'a');
    rmSync(join(repo.path, 'src/old.ts'));
    write('src/new.ts', 'new');
    const first = await git.commitOnBranch({
      repo: repo.path,
      branch: '10db/lane/a-123456',
      checkedOut: 'main',
      startAt: 'main',
      paths: ['a.txt', 'src'],
      message: 'Add a',
      opId: 'op-lane-001',
    });
    write('a.txt', 'a again');
    write('src/new.ts', 'new again');
    // The base still tracks src/old.ts and the lane deleted it: naming its folder again stages only
    // what differs from the lane's tip.
    const second = await git.commitOnBranch({
      repo: repo.path,
      branch: '10db/lane/a-123456',
      checkedOut: 'main',
      startAt: 'main',
      paths: ['a.txt', 'src'],
      message: 'Change a',
      opId: 'op-lane-002',
    });
    expect(rawGit('ls-tree', '-r', '--name-only', '10db/lane/a-123456', '--', 'src')).toBe(
      'src/new.ts',
    );
    const retry = await git.commitOnBranch({
      repo: repo.path,
      branch: '10db/lane/a-123456',
      checkedOut: 'main',
      startAt: 'main',
      paths: ['a.txt'],
      message: 'Add a',
      opId: 'op-lane-001',
    });
    expect(retry).toEqual({ sha: first.sha, alreadyCommitted: true });
    expect(rawGit('rev-parse', 'main')).toBe(base);
    expect(rawGit('symbolic-ref', 'HEAD')).toBe('refs/heads/main');
    expect(rawGit('diff', '--cached', '--name-only')).toBe('');
    expect(rawGit('rev-list', '--first-parent', `${base}..10db/lane/a-123456`)).toBe(
      `${second.sha}\n${first.sha}`,
    );
  });

  it('refuses a secret file, named or in a named folder, writing no object for it, and leaves one out when asked', async () => {
    const files = (entries: Record<string, string>) => {
      for (const [rel, text] of Object.entries(entries)) {
        mkdirSync(join(repo.path, rel, '..'), { recursive: true });
        write(rel, text);
      }
    };
    const blobOf = (rel: string) => rawGit('hash-object', '--', rel);
    const stored = (oid: string) => {
      try {
        rawGit('cat-file', '-e', oid);
        return true;
      } catch {
        return false;
      }
    };
    const tracked = () => rawGit('ls-tree', '-r', '--name-only', 'main').split('\n');
    const REFUSED = [
      { name: 'a .env file named', files: { '.env.local': 'TOKEN=one\n' }, paths: ['.env.local'] },
      {
        name: 'a .env file in a named folder',
        files: { 'pkg/a.ts': 'a', 'pkg/.env': 'TOKEN=two\n' },
        paths: ['pkg'],
      },
      {
        name: 'a file under a folder a .env link leads to',
        files: { 'secrets/key.txt': 'KEY=three\n' },
        link: true,
        paths: ['secrets/key.txt'],
      },
    ];
    for (const [i, row] of REFUSED.entries()) {
      if (i > 0) fresh();
      files(row.files);
      if (row.link === true) symlinkSync('secrets', join(repo.path, '.env'));
      const secret = Object.keys(row.files).find((rel) => !rel.endsWith('a.ts')) ?? '';
      const blob = blobOf(secret);
      await expect
        .soft(
          git.commit({
            repo: repo.path,
            paths: row.paths,
            message: 'x',
            opId: `op-secret-${String(i)}`,
            branch: 'main',
          }),
          row.name,
        )
        .rejects.toThrow(new RegExp(`${secret.replace(/\./g, '\\.')} is a secret file`));
      expect.soft(stored(blob), row.name).toBe(false);
    }

    fresh();
    files({ '.env.example': 'TOKEN=\n', 'a.txt': 'a' });
    await git.commit({
      repo: repo.path,
      paths: ['.env.example', 'a.txt'],
      message: 'Add a template',
      opId: 'op-secret-template',
      branch: 'main',
    });
    expect.soft(tracked(), 'a template').toEqual(expect.arrayContaining(['.env.example', 'a.txt']));

    fresh();
    files({
      'a.txt': 'a',
      '.env.local': 'TOKEN=four\n',
      'pkg/b.ts': 'b',
      'pkg/.env': 'TOKEN=five\n',
    });
    const blobs = [blobOf('.env.local'), blobOf('pkg/.env')];
    const left: string[] = [];
    await createGit({ onSecretsLeftOut: (_repo, paths) => left.push(...paths) }).commit({
      repo: repo.path,
      paths: ['a.txt', '.env.local', 'pkg'],
      message: 'Add a',
      opId: 'op-secret-left',
      branch: 'main',
      secrets: SecretHandling.LeaveOut,
    });
    expect.soft(tracked(), 'left out').toEqual(expect.arrayContaining(['a.txt', 'pkg/b.ts']));
    expect
      .soft(
        tracked().filter((rel) => rel.includes('.env')),
        'left out',
      )
      .toEqual([]);
    expect.soft(blobs.map(stored), 'left out').toEqual([false, false]);
    expect.soft(left.sort(), 'left out').toEqual(['.env.local', 'pkg/.env']);
  });

  describe("Claude Code's bookkeeping", () => {
    const nested = '.claude/hooks/.claude';
    const writeNested = () => {
      mkdirSync(join(repo.path, nested, '.cc-writes'), { recursive: true });
      write(`${nested}/.cc-writes/x.tmp`, 'tmp');
      write(`${nested}/scheduled_tasks.lock`, '{}');
      write('a.txt', 'a');
    };
    const tracked = () => rawGit('ls-tree', '-r', '--name-only', 'HEAD').split('\n');

    it('is never staged, nested in another .claude, named by its folder or file by file', async () => {
      const ROWS = [
        { name: 'named by its folder', paths: ['a.txt', nested] },
        {
          name: 'named file by file',
          paths: ['a.txt', `${nested}/.cc-writes/x.tmp`, `${nested}/scheduled_tasks.lock`],
        },
      ];
      for (const [i, { name, paths }] of ROWS.entries()) {
        if (i > 0) fresh();
        writeNested();
        const dropped: string[] = [];
        const logging = createGit({
          onBookkeepingDropped: (_repo, left) => dropped.push(...left.map((l) => l.rel)),
        });
        await logging.commit({
          repo: repo.path,
          paths,
          message: 'Add a',
          opId: 'op-bookkeeping-1',
          branch: 'main',
        });
        expect.soft(tracked(), name).toContain('a.txt');
        expect
          .soft(
            tracked().filter((p) => p.startsWith('.claude')),
            name,
          )
          .toEqual([]);
        expect
          .soft(dropped.sort(), name)
          .toEqual([`${nested}/.cc-writes/x.tmp`, `${nested}/scheduled_tasks.lock`]);
      }
    });

    describe('when an ignore rule covers it', () => {
      const named = [
        'a.txt',
        `${nested}/.cc-writes/x.tmp`,
        `${nested}/.cc-writes`,
        `${nested}/scheduled_tasks.lock`,
      ];
      const expectOnlyAStaged = async () => {
        const dropped: string[] = [];
        const logging = createGit({
          onBookkeepingDropped: (_repo, left) => dropped.push(...left.map((l) => l.rel)),
        });
        await logging.commit({
          repo: repo.path,
          paths: named,
          message: 'Add a',
          opId: 'op-bookkeeping-ign',
          branch: 'main',
        });
        expect(tracked()).toContain('a.txt');
        expect(tracked().filter((p) => p.startsWith('.claude'))).toEqual([]);
        expect(dropped).toEqual(expect.arrayContaining([`${nested}/.cc-writes/x.tmp`]));
      };

      it("commits when the repository's .gitignore or the user's default excludes file covers the named bookkeeping", async () => {
        writeNested();
        write('.gitignore', '.cc-writes/\nscheduled_tasks.lock\n');
        await expectOnlyAStaged();

        fresh();
        const config = tempDir('git-xdg');
        try {
          mkdirSync(join(config.path, 'git'));
          writeFileSync(join(config.path, 'git', 'ignore'), '**/.claude/.cc-writes/\n');
          vi.stubEnv('XDG_CONFIG_HOME', config.path);
          writeNested();
          await expectOnlyAStaged();
        } finally {
          vi.unstubAllEnvs();
          config.cleanup();
        }
      });

      it('still fails with the stage error for an ignored path that is not bookkeeping', async () => {
        write('.gitignore', 'secret.txt\n');
        write('secret.txt', 's');
        await expect(
          git.commit({
            repo: repo.path,
            paths: ['secret.txt'],
            message: 'x',
            opId: 'op-bookkeeping-ign2',
            branch: 'main',
          }),
        ).rejects.toThrow(/10db could not stage secret\.txt/);
      });
    });

    it('commits nothing when only bookkeeping is named, and still stages a real file under the nested .claude', async () => {
      writeNested();
      await expect(
        git.commit({
          repo: repo.path,
          paths: [nested],
          message: 'x',
          opId: 'op-bookkeeping-2',
          branch: 'main',
        }),
      ).rejects.toThrow(InvalidError);
      write(`${nested}/settings.json`, '{}');
      await git.commit({
        repo: repo.path,
        paths: [nested],
        message: 'Add settings',
        opId: 'op-bookkeeping-3',
        branch: 'main',
      });
      expect(tracked().filter((p) => p.startsWith('.claude'))).toEqual([`${nested}/settings.json`]);
    });
  });

  it('rejects a path that leaves the repo or names nothing, and reports nothing to commit, as an InvalidError', async () => {
    const outside = tempDir('git-outside');
    try {
      writeFileSync(join(outside.path, 'x.ts'), 'x');
      symlinkSync(outside.path, join(repo.path, 'link'));
      for (const path of ['../escape.txt', '/etc/hosts', '', 'link/x.ts']) {
        const error: unknown = await git
          .commit({
            repo: repo.path,
            paths: [path],
            message: 'x',
            opId: 'op-badpath-1',
            branch: 'main',
          })
          .catch((caught: unknown) => caught);
        expect.soft(error, JSON.stringify(path)).toBeInstanceOf(InvalidError);
      }
    } finally {
      outside.cleanup();
    }
    await expect(
      git.commit({
        repo: repo.path,
        paths: ['README.md'],
        message: 'x',
        opId: 'op-nothing-1',
        branch: 'main',
      }),
    ).rejects.toThrow(/Nothing to commit/);
  });

  it('records deletions of a named path', async () => {
    rmSync(join(repo.path, 'README.md'));
    await git.commit({
      repo: repo.path,
      paths: ['README.md'],
      message: 'Remove readme',
      opId: 'op-delete-01',
      branch: 'main',
    });
    expect(await git.changedPaths(repo.path)).toEqual([]);
  });

  it('serializes concurrent commits in one repo', async () => {
    write('x.txt', 'x');
    write('y.txt', 'y');
    const [x, y] = await Promise.all([
      git.commit({
        repo: repo.path,
        paths: ['x.txt'],
        message: 'x',
        opId: 'op-parallel-x',
        branch: 'main',
      }),
      git.commit({
        repo: repo.path,
        paths: ['y.txt'],
        message: 'y',
        opId: 'op-parallel-y',
        branch: 'main',
      }),
    ]);
    expect(x.sha).not.toBe(y.sha);
    expect(commitCount()).toBe(3);
  });
});

describe('history queries', () => {
  it('lists changed files and commits since a base, and reads each commit since it with its message and parents, oldest first, merges marked', async () => {
    const base = await git.head(repo.path);
    write('a.txt', 'a');
    const first = await git.commit({
      repo: repo.path,
      paths: ['a.txt'],
      message: 'feat: a\n\nValue: protects=a; fails_when=b',
      opId: 'op-messages-1',
      branch: 'main',
    });
    write('b.txt', 'b');
    expect(await git.changedFilesSince(repo.path, base)).toEqual(['a.txt', 'b.txt']);
    expect(await git.commitsSince(repo.path, base)).toEqual([first.sha]);
    expect(await git.lastCommitOf(repo.path, 'a.txt')).toBe(first.sha);
    expect(await git.lastCommitOf(repo.path, 'b.txt')).toBeNull();
    const second = await git.commit({
      repo: repo.path,
      paths: ['b.txt'],
      message: 'feat: b',
      opId: 'op-messages-2',
      branch: 'main',
    });
    expect(await git.lastCommitOf(repo.path, 'b.txt')).toBe(second.sha);
    expect(await git.lastCommitOf(repo.path, 'a.txt')).toBe(first.sha);
    const read = await git.commitMessagesSince(repo.path, base);
    expect(read.map((c) => [c.sha, c.parents])).toEqual([
      [first.sha, [base]],
      [second.sha, [first.sha]],
    ]);
    expect(read[0]?.message).toContain('Value: protects=a; fails_when=b');
    expect(read[1]?.message.startsWith('feat: b')).toBe(true);
    expect(await git.commitMessagesSince(repo.path, second.sha)).toEqual([]);
  });

  it("lists as changed since a start the branch's own changes, leaving out only what merges of the base brought in", async () => {
    const commitAll = (message: string, files: Record<string, string>) => {
      for (const [rel, text] of Object.entries(files)) write(rel, text);
      rawGit('add', ...Object.keys(files));
      rawGit('commit', '-q', '-m', message);
    };
    commitAll('start', { 'own.txt': 'start\n', 'both.txt': 'start\n' });
    const start = rawGit('rev-parse', 'HEAD');
    rawGit('branch', 'upstream');
    rawGit('checkout', '-q', 'upstream');
    commitAll('base moves', { 'base.txt': 'base\n' });
    // A branch with nothing of its own takes the base by a fast-forward: none of it is the branch's.
    rawGit('checkout', '-q', 'main');
    rawGit('merge', '-q', '--ff-only', 'upstream');
    expect(await git.changedFilesSince(repo.path, start, 'upstream')).toEqual([]);
    rawGit('checkout', '-q', 'upstream');
    commitAll('base again', { 'theirs.txt': 'theirs\n', 'both.txt': 'theirs\n' });
    rawGit('checkout', '-q', 'main');
    commitAll('ours', { 'own.txt': 'before the merge\n', 'both.txt': 'ours\n' });
    // A conflict the merge resolves by hand is the branch's own change.
    rawGit('merge', '-q', '--no-edit', 'upstream', '-X', 'theirs');
    write('both.txt', 'resolved\n');
    rawGit('add', 'both.txt');
    rawGit('commit', '-q', '--amend', '--no-edit');
    expect(await git.changedFilesSince(repo.path, start, 'upstream')).toEqual([
      'both.txt',
      'own.txt',
    ]);
    write('theirs.txt', 'after the merge\n');
    expect(await git.changedFilesSince(repo.path, start, 'upstream')).toEqual([
      'both.txt',
      'own.txt',
      'theirs.txt',
    ]);
    rawGit('checkout', '-q', '--', 'theirs.txt');
    // A branch that is not the base is the branch's own work once merged in.
    rawGit('checkout', '-q', '-b', 'side', start);
    commitAll('side', { 'side.txt': 'side\n' });
    rawGit('checkout', '-q', 'main');
    rawGit('merge', '-q', '--no-edit', 'side');
    expect(await git.changedFilesSince(repo.path, start, 'upstream')).toEqual([
      'both.txt',
      'own.txt',
      'side.txt',
    ]);
    // With no base named, or one that is not there, everything since the start is the branch's.
    expect(await git.changedFilesSince(repo.path, start)).toEqual([
      'base.txt',
      'both.txt',
      'own.txt',
      'side.txt',
      'theirs.txt',
    ]);
    expect(await git.changedFilesSince(repo.path, start, 'refs/remotes/origin/gone')).toEqual([
      'base.txt',
      'both.txt',
      'own.txt',
      'side.txt',
      'theirs.txt',
    ]);
  });

  it('lists the files committed between two commits, not what is uncommitted', async () => {
    const base = await git.head(repo.path);
    mkdirSync(join(repo.path, 'dir'));
    write('dir/a.txt', 'a');
    write('b.txt', 'b');
    const { sha } = await git.commit({
      repo: repo.path,
      paths: ['dir/a.txt', 'b.txt'],
      message: 'a and b',
      opId: 'op-history-2',
      branch: 'main',
    });
    write('c.txt', 'c');
    expect(await git.filesChangedBetween(repo.path, base, sha)).toEqual(['b.txt', 'dir/a.txt']);
    expect(await git.filesChangedBetween(repo.path, sha, sha)).toEqual([]);
  });

  it('counts the commits a tip has that a base lacks, those a merge brought in too', async () => {
    const base = rawGit('rev-parse', 'HEAD');
    rawGit('checkout', '-q', '-b', 'side');
    rawGit('commit', '-q', '--allow-empty', '-m', 'on the side');
    rawGit('checkout', '-q', 'main');
    rawGit('commit', '-q', '--allow-empty', '-m', 'on main');
    rawGit('merge', '-q', '--no-ff', '--no-edit', 'side');
    const tip = rawGit('rev-parse', 'HEAD');
    expect(await git.countCommits(repo.path, base, tip)).toBe(3);
    expect(await git.countCommits(repo.path, tip, base)).toBe(0);
  });

  it("resolves origin's remote-tracking branch by its exact name, never a branch named like it", async () => {
    const first = rawGit('rev-parse', 'HEAD');
    // No remote ref, but local branches a lane could make, named like it in full and short.
    rawGit('branch', 'refs/remotes/origin/main');
    rawGit('branch', 'origin/main');
    expect(await git.remoteTrackingCommit(repo.path, 'main')).toBeNull();
    rawGit('update-ref', 'refs/remotes/origin/main', first);
    rawGit('commit', '-q', '--allow-empty', '-m', 'later');
    rawGit('update-ref', 'refs/heads/origin/main', 'HEAD');
    expect(await git.remoteTrackingCommit(repo.path, 'main')).toBe(first);
    // An annotated tag stored at the ref is peeled to its commit.
    rawGit('tag', '-a', '-m', 'tagged', 'v1', first);
    rawGit('update-ref', 'refs/remotes/origin/main', rawGit('rev-parse', 'v1'));
    expect(await git.remoteTrackingCommit(repo.path, 'main')).toBe(first);
  });

  it("lists a commit's tracked files, not the checkout's, nor a link's target", async () => {
    const first = rawGit('rev-parse', 'HEAD');
    mkdirSync(join(repo.path, 'dir'));
    write('dir/a.txt', 'a');
    symlinkSync('dir', join(repo.path, 'link'));
    rawGit('add', 'dir/a.txt', 'link');
    rawGit('commit', '-q', '-m', 'files');
    write('untracked.txt', 'u');
    expect(await git.filesAt(repo.path, 'HEAD')).toEqual(['README.md', 'dir/a.txt', 'link']);
    expect(await git.filesAt(repo.path, first)).toEqual(['README.md']);
  });
});

describe('folderAt', () => {
  beforeEach(() => {
    mkdirSync(join(repo.path, 'a/b'), { recursive: true });
    mkdirSync(join(repo.path, 'a*'));
    write('a/b/x.lock', 'x');
    write('a/y.lock', 'yy');
    write('a*/z.lock', 'z');
    write('top.txt', 'top');
    symlinkSync('a', join(repo.path, 'linked'));
    symlinkSync('top.txt', join(repo.path, 'link.txt'));
    rawGit('add', '--all');
    rawGit('commit', '-q', '-m', 'files');
    write('untracked.txt', 'not committed');
  });

  it('lists only what a folder holds directly: regular files and folders, not links, not the worktree, a name read literally; nothing for a missing folder or a link; and rejects a missing branch', async () => {
    expect(await git.folderAt(repo.path, 'refs/heads/main', '')).toEqual({
      files: [
        { name: 'README.md', bytes: 10 },
        { name: 'top.txt', bytes: 3 },
      ],
      folders: ['a', 'a*'],
    });
    expect(await git.folderAt(repo.path, 'refs/heads/main', 'a')).toEqual({
      files: [{ name: 'y.lock', bytes: 2 }],
      folders: ['b'],
    });
    expect(await git.folderAt(repo.path, 'refs/heads/main', 'a*')).toEqual({
      files: [{ name: 'z.lock', bytes: 1 }],
      folders: [],
    });
    const empty = { files: [], folders: [] };
    expect(await git.folderAt(repo.path, 'refs/heads/main', 'nope')).toEqual(empty);
    expect(await git.folderAt(repo.path, 'refs/heads/main', 'linked')).toEqual(empty);
    await expect(git.folderAt(repo.path, 'refs/heads/nope', '')).rejects.toThrow();
  });
});

describe('commitAt', () => {
  it('resolves a ref to the commit it names and a commit to itself, and rejects a rev that names no commit', async () => {
    const sha = (await git.head(repo.path)).trim();
    expect(await git.commitAt(repo.path, 'refs/heads/main')).toBe(sha);
    expect(await git.commitAt(repo.path, sha)).toBe(sha);
    await expect(git.commitAt(repo.path, 'refs/heads/nope')).rejects.toThrow();
    await expect(git.commitAt(repo.path, '-h')).rejects.toThrow();
  });
});

describe('gitDirs', () => {
  it("names one directory for both in an ordinary checkout, and a linked worktree's own git dir and the main repository's common dir", async () => {
    const gitDir = join(realpathSync(repo.path), '.git');
    expect(await git.gitDirs(repo.path)).toEqual({ gitDir, commonDir: gitDir });
    const outside = tempDir('worktree');
    try {
      const checkout = join(outside.path, 'wt');
      rawGit('worktree', 'add', '-q', '-b', 'wt', checkout);
      const commonDir = join(realpathSync(repo.path), '.git');
      expect(await git.gitDirs(checkout)).toEqual({
        gitDir: join(commonDir, 'worktrees', 'wt'),
        commonDir,
      });
    } finally {
      outside.cleanup();
    }
  });
});

describe('untrackedAndIgnored', () => {
  it('lists untracked and ignored entries, an ignored folder once, and no tracked change, up to the cap', async () => {
    write('.gitignore', 'data/\n');
    rawGit('add', '.gitignore');
    rawGit('commit', '-q', '-m', 'ignore data');
    mkdirSync(join(repo.path, 'data'));
    write('README.md', 'edited');
    write('notes.txt', 'n');
    write('data/a.db', 'x');
    write('data/b.db', 'y');
    expect(await git.untrackedAndIgnored(repo.path, 50)).toEqual(['notes.txt', 'data/']);
    expect(await git.untrackedAndIgnored(repo.path, 1)).toEqual(['notes.txt']);
  });
});

describe('changedPaths', () => {
  // Value: protects=a path list of any size is read, a changed file under a named folder included;
  // fails_when=a long list goes on one command line again, or matching it drops what lies under a folder;
  // why_new=escaped bug: "spawn E2BIG" dropped a whole watcher batch; no_claim=other callers' lists
  it('reads a list of paths too long for one command line', async () => {
    // Past ARG_MAX on macOS and Linux.
    const absent = Array.from({ length: 50_000 }, (_, i) => `${'x'.repeat(100)}/${String(i)}`);
    mkdirSync(join(repo.path, 'notes'));
    write('notes/new.txt', 'n');
    write('unasked.txt', 'n');

    expect(await git.changedPaths(repo.path, [...absent, 'notes'])).toEqual(['notes/new.txt']);
    const blobs = await git.blobsAt(repo.path, 'HEAD', [...absent, 'README.md']);
    expect(blobs.filter((entry) => entry.blob !== null)).toEqual([
      { path: 'README.md', blob: rawGit('rev-parse', 'HEAD:README.md'), mode: '100644' },
    ]);
  });

  it('reports each kind of change, nothing for an ignored or only touched file, and only the paths it is asked about', async () => {
    const ROWS: readonly { name: string; arrange: () => void; expected: string[] }[] = [
      {
        name: 'a modified file',
        arrange: () => {
          write('README.md', 'edited');
        },
        expected: ['README.md'],
      },
      {
        name: 'an untracked file',
        arrange: () => {
          write('new.txt', 'n');
        },
        expected: ['new.txt'],
      },
      {
        name: 'a deleted file',
        arrange: () => {
          rmSync(join(repo.path, 'README.md'));
        },
        expected: ['README.md'],
      },
      {
        name: 'a staged rename, as the old path gone and the new one added',
        arrange: () => {
          rawGit('mv', 'README.md', 'DOC.md');
        },
        expected: ['DOC.md', 'README.md'],
      },
      {
        name: 'a file made executable',
        arrange: () => {
          chmodSync(join(repo.path, 'README.md'), 0o755);
        },
        expected: ['README.md'],
      },
      {
        name: 'a file swapped for a link',
        arrange: () => {
          rmSync(join(repo.path, 'README.md'));
          symlinkSync('/etc/hosts', join(repo.path, 'README.md'));
        },
        expected: ['README.md'],
      },
      {
        name: 'a path containing a space',
        arrange: () => {
          write('with space.txt', 's');
        },
        expected: ['with space.txt'],
      },
      {
        name: 'nothing for an ignored file',
        arrange: () => {
          write('.git/info/exclude', 'build/\n');
          mkdirSync(join(repo.path, 'build'));
          write('build/out.js', 'x');
        },
        expected: [],
      },
      {
        name: "nothing for a copy app's untracked run-state folder",
        arrange: () => {
          mkdirSync(join(repo.path, '.tendb-run-cpy_1'));
          write('.tendb-run-cpy_1/alive', 'x');
        },
        expected: [],
      },
      {
        name: 'nothing for a file only touched',
        arrange: () => {
          const later = new Date(Date.now() + 60_000);
          utimesSync(join(repo.path, 'README.md'), later, later);
        },
        expected: [],
      },
    ];
    for (const [i, { name, arrange, expected }] of ROWS.entries()) {
      if (i > 0) fresh();
      arrange();
      expect.soft(await git.changedPaths(repo.path), name).toEqual(expected);
    }

    fresh();
    write('README.md', 'edited');
    write('new.txt', 'n');
    write('other.txt', 'o');
    expect(await git.changedPaths(repo.path, ['new.txt', 'README.md', 'gone.txt'])).toEqual([
      'README.md',
      'new.txt',
    ]);
  });

  // A read that refreshed the index would hold index.lock, and a lane's commit running then fails.
  it('leaves a stale index unwritten', async () => {
    const index = join(repo.path, '.git', 'index');
    const later = new Date(Date.now() + 60_000);
    utimesSync(join(repo.path, 'README.md'), later, later);
    const before = readFileSync(index);
    expect(await git.changedPaths(repo.path)).toEqual([]);
    expect(readFileSync(index).equals(before)).toBe(true);
  });
});

describe('changedEntries', () => {
  it('says how each path differs from HEAD, sorted, a rename as the old gone and the new untracked, and cuts at the cap counting the rest', async () => {
    write('old.txt', 'o');
    rawGit('add', 'old.txt');
    rawGit('commit', '-q', '-m', 'old');
    write('README.md', 'edited');
    write('new.txt', 'n');
    rawGit('mv', 'old.txt', 'moved.txt');

    expect(await git.changedEntries(repo.path, 10)).toEqual({
      entries: [
        { path: 'README.md', status: 'M' },
        { path: 'moved.txt', status: '?' },
        { path: 'new.txt', status: '?' },
        { path: 'old.txt', status: 'D' },
      ],
      more: 0,
    });

    fresh();
    for (const name of ['a', 'b', 'c', 'd']) write(`${name}.txt`, name);

    expect(await git.changedEntries(repo.path, 3)).toEqual({
      entries: [
        { path: 'a.txt', status: '?' },
        { path: 'b.txt', status: '?' },
        { path: 'c.txt', status: '?' },
      ],
      more: 1,
    });
  });
});

describe('branches and remotes', () => {
  it("reads the current branch, null when HEAD is detached, and a remote's URL, null when there is no such remote", async () => {
    expect(await git.remoteUrl(repo.path, 'origin')).toBeNull();
    rawGit('remote', 'add', 'origin', '/nowhere/x.git');
    expect(await git.remoteUrl(repo.path, 'origin')).toBe('/nowhere/x.git');
    expect(await git.currentBranch(repo.path)).toBe('main');
    rawGit('checkout', '-q', '--detach');
    expect(await git.currentBranch(repo.path)).toBeNull();
  });

  it('switches to a new branch from a start point, with no upstream', async () => {
    const base = rawGit('rev-parse', 'HEAD');
    write('later.txt', 'later');
    rawGit('add', 'later.txt');
    rawGit('commit', '-q', '-m', 'later');
    await git.switchNewBranch(repo.path, '10db/greetings-0a1b2c3d', base);
    expect(rawGit('branch', '--show-current')).toBe('10db/greetings-0a1b2c3d');
    expect(rawGit('rev-parse', 'HEAD')).toBe(base);
    expect(() => rawGit('rev-parse', '--abbrev-ref', '@{u}')).toThrow(/no upstream configured/);
    await expect(git.switchNewBranch(repo.path, '10db/greetings-0a1b2c3d', base)).rejects.toThrow(
      /already exists/,
    );
  });

  it('answers where the checkout was when it switched: a branch and its tip, or a detached commit', async () => {
    const main = rawGit('rev-parse', 'HEAD');
    expect(await git.switchNewBranch(repo.path, '10db/a-0a1b2c3d', 'main')).toEqual({
      branch: 'main',
      sha: main,
    });
    rawGit('checkout', '-q', '--detach', 'main');
    expect(await git.switchNewBranch(repo.path, '10db/b-0a1b2c3d', 'main')).toEqual({
      branch: null,
      sha: main,
    });
  });
});

describe('switchBack', () => {
  const BATCH = '10db/greetings-0a1b2c3d';
  /** The checkout as a cut leaves it: on the batch's branch with one commit, switched from `from`. */
  async function cutFrom(from: 'main' | 'detached') {
    if (from === 'detached') rawGit('checkout', '-q', '--detach', 'main');
    const place = await git.switchNewBranch(repo.path, BATCH, 'HEAD');
    if (place === null) throw new Error('a place expected');
    write('work.txt', 'work');
    rawGit('add', 'work.txt');
    rawGit('commit', '-q', '-m', 'work');
    return place;
  }
  const where = () => ({
    branch: rawGit('branch', '--show-current'),
    head: rawGit('rev-parse', 'HEAD'),
    status: rawGit('status', '--porcelain'),
  });
  /** Commits `files` on the checked-out branch, as the builder would. */
  const commitFiles = (files: Record<string, string>) => {
    for (const [rel, text] of Object.entries(files)) write(rel, text);
    rawGit('add', '--', ...Object.keys(files));
    rawGit('commit', '-q', '-m', 'files');
  };
  /**
   * A lane's commit of `rel` through the daemon's own `Git.commit` while another git holds
   * index.lock, so the checkout's index is left as it was before the commit.
   */
  const commitWithIndexLocked = async (rel: string, text: string) => {
    write(rel, text);
    const lock = join(repo.path, '.git', 'index.lock');
    writeFileSync(lock, '');
    try {
      await git.commit({
        repo: repo.path,
        paths: [rel],
        message: 'lane',
        opId: `op-${rel}`,
        branch: BATCH,
      });
    } finally {
      rmSync(lock);
    }
  };

  interface Row {
    name: string;
    from: 'main' | 'detached';
    /** On main, before the cut. */
    prepare?: () => void;
    /** What happens to the checkout after the cut. */
    arrange?: () => void | Promise<void>;
    outcome: SwitchBack;
    /** Where HEAD ends up: a branch name, or '' when detached. */
    branch: string;
    /** More to check once it has run, each check labelled `label`. */
    check?: (label: string) => void;
  }
  const ROWS: readonly Row[] = [
    {
      name: 'switches a clean checkout back to its branch',
      from: 'main',
      outcome: { kind: 'switched' },
      branch: 'main',
    },
    {
      name: 'detaches a clean checkout back at its commit',
      from: 'detached',
      outcome: { kind: 'switched' },
      branch: '',
    },
    {
      name: 'leaves a checkout with an uncommitted change',
      from: 'main',
      arrange: () => {
        write('work.txt', 'more work');
      },
      outcome: { kind: 'dirty', paths: ['work.txt'] },
      branch: BATCH,
    },
    {
      name: 'leaves a checkout with an untracked file',
      from: 'main',
      arrange: () => {
        write('notes.txt', 'mine');
      },
      outcome: { kind: 'dirty', paths: ['notes.txt'] },
      branch: BATCH,
    },
    {
      name: 'leaves a checkout the builder moved to another branch',
      from: 'main',
      arrange: () => {
        rawGit('switch', '-q', '-c', 'elsewhere');
      },
      outcome: { kind: 'moved', found: 'elsewhere' },
      branch: 'elsewhere',
    },
    {
      name: 'leaves a checkout the builder detached',
      from: 'main',
      arrange: () => {
        rawGit('checkout', '-q', '--detach');
      },
      outcome: { kind: 'moved', found: null },
      branch: '',
    },
    {
      name: 'leaves a checkout whose branch was deleted since',
      from: 'main',
      arrange: () => {
        rawGit('branch', '-D', 'main');
      },
      outcome: { kind: 'gone' },
      branch: BATCH,
    },
    {
      name: 'leaves an ignored file the switch would overwrite with the tracked one',
      from: 'main',
      prepare: () => {
        commitFiles({ 'cfg.local': 'main' });
      },
      arrange: () => {
        rawGit('rm', '-q', 'cfg.local');
        commitFiles({ '.gitignore': 'cfg.local\n' });
        write('cfg.local', 'mine');
      },
      outcome: { kind: 'ignored', paths: ['cfg.local'] },
      branch: BATCH,
      check: (label) => {
        expect.soft(readFileSync(join(repo.path, 'cfg.local'), 'utf8'), label).toBe('mine');
      },
    },
    {
      name: 'leaves an ignored directory the switch would replace with a tracked file',
      from: 'main',
      prepare: () => {
        commitFiles({ logs: 'main log' });
      },
      arrange: () => {
        rawGit('rm', '-q', 'logs');
        commitFiles({ '.gitignore': 'logs/\n' });
        mkdirSync(join(repo.path, 'logs'));
        write('logs/keep.txt', 'mine');
      },
      outcome: { kind: 'ignored', paths: ['logs/'] },
      branch: BATCH,
      check: (label) => {
        expect.soft(readFileSync(join(repo.path, 'logs', 'keep.txt'), 'utf8'), label).toBe('mine');
      },
    },
    {
      name: 'switches past ignored files the switch does not touch, and keeps them',
      from: 'main',
      prepare: () => {
        commitFiles({ '.gitignore': 'build/\n' });
      },
      arrange: () => {
        mkdirSync(join(repo.path, 'build'));
        write('build/out.txt', 'built');
      },
      outcome: { kind: 'switched' },
      branch: 'main',
      check: (label) => {
        expect.soft(readFileSync(join(repo.path, 'build', 'out.txt'), 'utf8'), label).toBe('built');
      },
    },
    {
      name: "leaves a checkout whose index a lane's commit of a changed file left behind",
      from: 'main',
      prepare: () => {
        commitFiles({ 'a.txt': 'main' });
      },
      arrange: () => commitWithIndexLocked('a.txt', 'lane'),
      outcome: { kind: 'dirty', paths: ['a.txt'] },
      branch: BATCH,
      check: (label) => {
        expect.soft(readFileSync(join(repo.path, 'a.txt'), 'utf8'), label).toBe('lane');
      },
    },
    {
      name: "leaves a checkout whose index a lane's commit of a new file left behind",
      from: 'main',
      arrange: () => commitWithIndexLocked('b.txt', 'lane'),
      outcome: { kind: 'dirty', paths: ['b.txt'] },
      branch: BATCH,
      check: (label) => {
        expect.soft(readFileSync(join(repo.path, 'b.txt'), 'utf8'), label).toBe('lane');
      },
    },
    {
      name: 'leaves a checkout with staged work its files no longer show, and loses none of it',
      from: 'main',
      prepare: () => {
        commitFiles({ 'a.txt': 'a\n' });
      },
      arrange: () => {
        write('plan.md', 'draft\n');
        rawGit('add', 'plan.md');
        rmSync(join(repo.path, 'plan.md'));
        write('a.txt', 'v2\n');
        rawGit('add', 'a.txt');
        write('a.txt', 'a\n');
      },
      outcome: { kind: 'dirty', paths: ['a.txt', 'plan.md'] },
      branch: BATCH,
      check: (label) => {
        expect.soft(rawGit('show', ':plan.md'), label).toBe('draft');
        expect.soft(rawGit('show', ':a.txt'), label).toBe('v2');
      },
    },
  ];
  /** Each row whose outcome is one of `kinds`, on a repository of its own. */
  async function expectSwitchBack(kinds: readonly SwitchBack['kind'][]): Promise<void> {
    const rows = ROWS.filter((row) => kinds.includes(row.outcome.kind));
    for (const [i, { name, from, prepare, arrange, outcome, branch, check }] of rows.entries()) {
      if (i > 0) fresh();
      prepare?.();
      const place = await cutFrom(from);
      await arrange?.();
      const before = where();
      expect.soft(await git.switchBack(repo.path, BATCH, place), name).toEqual(outcome);
      const after = where();
      expect.soft(after.branch, name).toBe(branch);
      if (outcome.kind === 'switched') {
        expect.soft(after.head, name).toBe(place.sha);
        expect.soft(after.status, name).toBe('');
        expect.soft(existsSync(join(repo.path, 'work.txt')), name).toBe(false);
        // The batch's branch keeps its work.
        expect.soft(rawGit('show', `${BATCH}:work.txt`), name).toBe('work');
      } else {
        expect.soft(after, name).toEqual(before);
      }
      check?.(name);
    }
  }

  it('switches a clean checkout back to its branch or detached commit, past ignored files it does not touch', async () => {
    await expectSwitchBack(['switched']);
  });

  it('leaves a checkout with uncommitted, untracked or staged work, or an index a lane commit left behind, losing none of it', async () => {
    await expectSwitchBack(['dirty']);
  });

  it('leaves a checkout the builder moved or detached, or whose branch was deleted since', async () => {
    await expectSwitchBack(['moved', 'gone']);
  });

  it('leaves an ignored file or directory the switch would overwrite with a tracked one', async () => {
    await expectSwitchBack(['ignored']);
  });

  it('leaves a checkout whose branch is checked out in another worktree, or another worktree is rebasing, as git would', async () => {
    const worktree = tempDir('main-worktree');
    try {
      const place = await cutFrom('main');
      const other = join(worktree.path, 'app-main');
      rawGit('worktree', 'add', '-q', other, 'main');
      const before = where();
      expect(await git.switchBack(repo.path, BATCH, place)).toEqual({
        kind: 'checked_out',
        path: realpathSync(other),
      });
      expect(where()).toEqual(before);
    } finally {
      worktree.cleanup();
    }

    fresh();
    const elsewhere = tempDir('rebasing-worktree');
    try {
      commitFiles({ 'second.txt': 'second' });
      const place = await cutFrom('main');
      const other = join(elsewhere.path, 'app-main');
      rawGit('worktree', 'add', '-q', other, 'main');
      // A rebase that stops after its first pick leaves the worktree detached, mid-rebase on main.
      expect(() =>
        execFileSync('git', ['-C', other, 'rebase', '-q', '--exec', 'false', 'HEAD~1'], {
          env: isolatedGitEnv(),
          stdio: 'pipe',
        }),
      ).toThrow();
      expect(
        execFileSync('git', ['-C', other, 'branch', '--show-current'], { env: isolatedGitEnv() })
          .toString()
          .trim(),
      ).toBe('');
      const before = where();
      expect(await git.switchBack(repo.path, BATCH, place)).toEqual({
        kind: 'checked_out',
        path: realpathSync(other),
      });
      expect(where()).toEqual(before);
    } finally {
      elsewhere.cleanup();
    }
  });

  it('puts the files back when HEAD cannot be moved, and says why', async () => {
    const place = await cutFrom('main');
    const lock = join(repo.path, '.git', 'HEAD.lock');
    writeFileSync(lock, '');
    try {
      await expect(git.switchBack(repo.path, BATCH, place)).rejects.toThrow(InvalidError);
    } finally {
      rmSync(lock);
    }
    expect(where()).toMatchObject({ branch: BATCH, status: '' });
    expect(readFileSync(join(repo.path, 'work.txt'), 'utf8')).toBe('work');
  });
});

describe('network calls', () => {
  let remote: ReturnType<typeof createTempRepoWithOrigin>;
  beforeEach(() => {
    remote = createTempRepoWithOrigin();
  });
  afterEach(() => {
    remote.cleanup();
  });

  const net = { env: NETWORK_ENV, timeoutMs: 10_000 };
  const local = (...args: string[]) =>
    execFileSync('git', ['-C', remote.repo.path, ...args], { env: isolatedGitEnv() })
      .toString()
      .trim();
  const origin = (...args: string[]) =>
    execFileSync('git', ['-C', remote.origin.path, ...args], { env: isolatedGitEnv() })
      .toString()
      .trim();
  /** Another clone adds a commit to `branch` on origin, as a teammate would. */
  function pushFromElsewhere(branch: string, file: string): string {
    const other = createTempClone(remote.origin.path);
    try {
      const g = (...args: string[]) =>
        execFileSync('git', ['-C', other.path, ...args], { env: isolatedGitEnv(), stdio: 'pipe' })
          .toString()
          .trim();
      if (branch !== 'main') g('switch', '-q', '-c', branch);
      writeFileSync(join(other.path, file), file);
      g('add', file);
      g('commit', '-q', '-m', `Add ${file}`);
      g('push', '-q', 'origin', branch);
      return g('rev-parse', 'HEAD');
    } finally {
      other.cleanup();
    }
  }

  it('fetches the base branch into origin/<branch> without touching the checkout, and fails to fetch a branch origin does not have', async () => {
    const before = local('rev-parse', 'HEAD');
    const upstream = pushFromElsewhere('main', 'upstream.txt');
    await git.fetch(remote.repo.path, 'main', net);
    expect(local('rev-parse', 'origin/main')).toBe(upstream);
    expect(local('rev-parse', 'HEAD')).toBe(before);
    const failure = git.fetch(remote.repo.path, 'develop', net);
    await expect(failure).rejects.toBeInstanceOf(GitNetworkError);
    await expect(failure).rejects.toMatchObject({ kind: 'failed' });
  });

  it('says whether origin has a branch, without fetching it or touching the checkout, and fails rather than answering no when origin cannot be asked', async () => {
    pushFromElsewhere('feature/x', 'x.txt');
    const before = local('rev-parse', 'HEAD');
    expect(await git.branchOnOrigin(remote.repo.path, 'main', net)).toBe(true);
    expect(await git.branchOnOrigin(remote.repo.path, 'feature/x', net)).toBe(true);
    expect(await git.branchOnOrigin(remote.repo.path, 'feature/y', net)).toBe(false);
    // Only a whole branch name counts, not one that merely ends the same way.
    expect(await git.branchOnOrigin(remote.repo.path, 'x', net)).toBe(false);
    expect(local('rev-parse', 'HEAD')).toBe(before);
    expect(local('branch', '--list', '-r')).not.toContain('feature/x');

    // A checkout of its own: the daemon pinned this one's origin on its first call.
    remote.cleanup();
    remote = createTempRepoWithOrigin();
    local('remote', 'set-url', 'origin', 'git@example.invalid:hang.git');
    const hang = {
      env: { ...NETWORK_ENV, GIT_SSH_COMMAND: 'sleep 5; true', GIT_SSH_VARIANT: 'simple' },
      timeoutMs: 300,
    };
    await expect(git.branchOnOrigin(remote.repo.path, 'main', hang)).rejects.toMatchObject({
      kind: 'timeout',
    });
  });

  it('pushes a branch and records its upstream, reporting how long the push ran and what git printed, and pushing it again changes nothing', async () => {
    await git.switchNewBranch(remote.repo.path, '10db/x-0a1b2c3d', 'main');
    writeFileSync(join(remote.repo.path, 'x.txt'), 'x');
    local('add', 'x.txt');
    local('commit', '-q', '-m', 'Add x');
    const run = await git.push(remote.repo.path, '10db/x-0a1b2c3d', net);
    expect(run.durationMs).toBeGreaterThanOrEqual(0);
    expect(run.output).toContain('[new branch]');
    const sha = local('rev-parse', 'HEAD');
    expect(origin('rev-parse', 'refs/heads/10db/x-0a1b2c3d')).toBe(sha);
    expect(local('rev-parse', '--abbrev-ref', '@{u}')).toBe('origin/10db/x-0a1b2c3d');
    await git.push(remote.repo.path, '10db/x-0a1b2c3d', net);
    expect(origin('rev-parse', 'refs/heads/10db/x-0a1b2c3d')).toBe(sha);
  });

  it('deletes a pushed branch from origin only while origin still has what 10db pushed, and forgets its tracking ref either way', async () => {
    const push = async (branch: string): Promise<string> => {
      await git.switchNewBranch(remote.repo.path, branch, 'main');
      writeFileSync(join(remote.repo.path, `${branch.replace('/', '-')}.txt`), branch);
      local('add', '-A');
      local('commit', '-q', '-m', `Add ${branch}`);
      await git.push(remote.repo.path, branch, net);
      local('switch', '-q', 'main');
      return local('rev-parse', branch);
    };
    const onOrigin = (branch: string) =>
      origin('for-each-ref', '--format=%(objectname)', `refs/heads/${branch}`);
    const tracking = (branch: string) =>
      local('for-each-ref', '--format=%(objectname)', `refs/remotes/origin/${branch}`);

    const done = await push('10db/done-0a1b2c3d');
    pushFromElsewhere('feature/10db/other', 'other.txt');
    expect(await git.originBranchTips(remote.repo.path, '10db/', net)).toEqual(
      new Map([['10db/done-0a1b2c3d', done]]),
    );
    await expect(
      git.deletePushedBranch(remote.repo.path, '10db/done-0a1b2c3d', done, net),
    ).resolves.toBe(PushedBranchDeletion.Deleted);
    expect(onOrigin('10db/done-0a1b2c3d')).toBe('');
    expect(tracking('10db/done-0a1b2c3d')).toBe('');

    const moved = await push('10db/moved-0a1b2c3d');
    const main = origin('rev-parse', 'refs/heads/main');
    origin('update-ref', 'refs/heads/10db/moved-0a1b2c3d', main);
    await expect(
      git.deletePushedBranch(remote.repo.path, '10db/moved-0a1b2c3d', moved, net),
    ).resolves.toBe(PushedBranchDeletion.Moved);
    expect(onOrigin('10db/moved-0a1b2c3d')).toBe(main);
    expect(tracking('10db/moved-0a1b2c3d')).toBe('');

    const gone = await push('10db/gone-0a1b2c3d');
    origin('update-ref', '-d', 'refs/heads/10db/gone-0a1b2c3d');
    await expect(
      git.deletePushedBranch(remote.repo.path, '10db/gone-0a1b2c3d', gone, net),
    ).resolves.toBe(PushedBranchDeletion.Gone);
    expect(tracking('10db/gone-0a1b2c3d')).toBe('');
  });

  it('reports a rejected push with its duration and what git printed, and never forces it', async () => {
    const theirs = pushFromElsewhere('10db/x-0a1b2c3d', 'theirs.txt');
    await git.switchNewBranch(remote.repo.path, '10db/x-0a1b2c3d', 'main');
    writeFileSync(join(remote.repo.path, 'ours.txt'), 'ours');
    local('add', 'ours.txt');
    local('commit', '-q', '-m', 'Add ours');
    const error: unknown = await git
      .push(remote.repo.path, '10db/x-0a1b2c3d', net)
      .catch((caught: unknown) => caught);
    if (!(error instanceof GitNetworkError)) throw new Error('expected the push to be refused');
    expect(error).toMatchObject({ name: 'GitNetworkError', kind: 'rejected' });
    expect(error.durationMs).toBeGreaterThanOrEqual(0);
    expect(error.output).toContain('rejected');
    expect(origin('rev-parse', 'refs/heads/10db/x-0a1b2c3d')).toBe(theirs);
  });

  it('pushes a commit of pictures alone to a branch of origin, replacing it, and leaves the checkout be', async () => {
    const files = tempDir('pr-pictures');
    try {
      writeFileSync(join(files.path, 'b.png'), 'before');
      writeFileSync(join(files.path, 'a.png'), 'after');
      const head = local('rev-parse', 'HEAD');
      const status = local('status', '--porcelain');
      const author = { name: '10db', email: '1+octo@users.noreply.github.com' };
      const sha = await git.picturesCommit(remote.repo.path, {
        files: [
          { name: '1-settings-before.png', path: join(files.path, 'b.png') },
          { name: '1-settings-after.png', path: join(files.path, 'a.png') },
        ],
        author,
        message: 'Pictures',
      });
      await git.pushCommitTo(remote.repo.path, sha, '10db-pictures/pass-1', net);
      expect(origin('rev-parse', 'refs/heads/10db-pictures/pass-1')).toBe(sha);
      expect(origin('ls-tree', '--name-only', sha)).toBe(
        '1-settings-after.png\n1-settings-before.png',
      );
      expect(origin('cat-file', 'blob', `${sha}:1-settings-before.png`)).toBe('before');
      // No parent, and the no-reply address as author and committer, which GitHub accepts.
      expect(origin('show', '-s', '--format=%ae|%ce|%P', sha)).toBe(
        `${author.email}|${author.email}|`,
      );
      expect(local('rev-parse', 'HEAD')).toBe(head);
      expect(local('status', '--porcelain')).toBe(status);
      // The pictures changed: the branch is replaced, not added to.
      const next = await git.picturesCommit(remote.repo.path, {
        files: [{ name: '1-settings-after.png', path: join(files.path, 'b.png') }],
        author,
        message: 'Pictures',
      });
      await git.pushCommitTo(remote.repo.path, next, '10db-pictures/pass-1', net);
      expect(origin('rev-parse', 'refs/heads/10db-pictures/pass-1')).toBe(next);
    } finally {
      files.cleanup();
    }
  });

  it('times out a fetch that hangs, and stops one when its signal aborts', async () => {
    local('remote', 'set-url', 'origin', 'git@example.invalid:hang.git');
    // ssh is replaced by a command that hangs; git appends the host and command as arguments.
    const hang = {
      env: { ...NETWORK_ENV, GIT_SSH_COMMAND: 'sleep 5; true', GIT_SSH_VARIANT: 'simple' },
      timeoutMs: 300,
    };
    await expect(git.fetch(remote.repo.path, 'main', hang)).rejects.toMatchObject({
      kind: 'timeout',
    });
    const controller = new AbortController();
    const pending = git.fetch(remote.repo.path, 'main', {
      ...hang,
      timeoutMs: 10_000,
      signal: controller.signal,
    });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ kind: 'aborted' });
  });

  it('stops a push that runs past its timeout, with every process its transport started', async () => {
    // Set before the daemon's first call there, which records origin's URLs.
    local('remote', 'set-url', '--push', 'origin', HANGING_SSH_URL);
    await git.switchNewBranch(remote.repo.path, '10db/x-0a1b2c3d', 'main');
    const ssh = hangingSsh(30);
    try {
      const push = git.push(remote.repo.path, '10db/x-0a1b2c3d', {
        env: { ...NETWORK_ENV, ...ssh.env },
        timeoutMs: 1_000,
      });
      const timedOut = expect(push).rejects.toMatchObject({ kind: 'timeout' });
      const child = await ssh.childPid();
      await timedOut;
      await waitFor(() => !alive(child), 2_000);
      expect(() => origin('rev-parse', '--verify', '-q', 'refs/heads/10db/x-0a1b2c3d')).toThrow();
    } finally {
      ssh.cleanup();
    }
  });

  it('runs one fetch of a checkout at a time, so two never race for the same ref', async () => {
    local('remote', 'set-url', 'origin', HANGING_SSH_URL);
    const dir = tempDir('fetch-order');
    try {
      const log = join(dir.path, 'transport.log');
      const release = join(dir.path, 'release');
      // A transport that records when it starts and ends, and holds the fetch until the test lets go.
      const call = {
        env: {
          ...NETWORK_ENV,
          GIT_SSH_VARIANT: 'simple',
          GIT_SSH_COMMAND: `echo start >> '${log}'; while [ ! -e '${release}' ]; do sleep 0.05; done; echo end >> '${log}'; exit 1`,
        },
        timeoutMs: 10_000,
      };
      const entries = () =>
        existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
      const starts = () => entries().filter((line) => line === 'start').length;
      const both = Promise.allSettled([
        git.fetch(remote.repo.path, 'main', call),
        git.fetch(remote.repo.path, 'main', call),
      ]);
      await waitFor(() => starts() >= 1);
      // A second fetch running beside the first starts its transport within this time.
      await waitFor(() => starts() >= 2, 1_000).catch(() => undefined);
      writeFileSync(release, '');
      await both;
      expect(entries()).toEqual(['start', 'end', 'start', 'end']);
    } finally {
      dir.cleanup();
    }
  });

  it('fetch updates and push sends from the repository it is given when the network environment carries hook variables', async () => {
    const ROWS = [
      {
        name: 'fetch updates',
        act: async (env: Readonly<Record<string, string>>) => {
          const upstream = pushFromElsewhere('main', 'upstream.txt');
          await git.fetch(remote.repo.path, 'main', { env, timeoutMs: 10_000 });
          expect(local('rev-parse', 'origin/main')).toBe(upstream);
        },
      },
      {
        name: 'push sends from',
        act: async (env: Readonly<Record<string, string>>) => {
          await git.switchNewBranch(remote.repo.path, '10db/x-0a1b2c3d', 'main');
          await git.push(remote.repo.path, '10db/x-0a1b2c3d', { env, timeoutMs: 10_000 });
          expect(origin('rev-parse', 'refs/heads/10db/x-0a1b2c3d')).toBe(
            local('rev-parse', 'HEAD'),
          );
        },
      },
    ];
    for (const { name, act } of ROWS) {
      // The network environment is the builder's login environment, which a daemon started from a
      // git hook may have captured with GIT_DIR and friends in it.
      const decoy = createDecoyRepo();
      try {
        const before = decoy.snapshot();
        let failure: unknown;
        await act({ ...NETWORK_ENV, ...decoy.hookVariables }).catch((error: unknown) => {
          failure = error;
        });
        expect.soft(decoy.snapshot(), name).toEqual(before);
        expect.soft(failure, name).toBeUndefined();
      } finally {
        decoy.cleanup();
      }
    }
  });
});

describe('git hook variables in the daemon environment', () => {
  // Git exports GIT_DIR, GIT_INDEX_FILE and friends to a hook. A daemon started from one must
  // still act on the repository it is given, never on the one the variables point at.
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    {
      name: 'head reads',
      act: async () => {
        expect(await git.head(repo.path)).toBe(rawGit('rev-parse', 'HEAD'));
      },
    },
    {
      name: 'status reads',
      act: async () => {
        write('new.txt', 'n');
        expect(await git.changedPaths(repo.path)).toEqual(['new.txt']);
      },
    },
    {
      name: 'commit writes to',
      act: async () => {
        write('a.txt', 'a');
        await git.commit({
          repo: repo.path,
          paths: ['a.txt'],
          message: 'a',
          opId: 'op-hook-1',
          branch: 'main',
        });
        expect(commitCount()).toBe(2);
      },
    },
    {
      name: 'currentBranch reads',
      act: async () => {
        expect(await git.currentBranch(repo.path)).toBe('main');
      },
    },
    {
      name: 'remoteUrl reads',
      act: async () => {
        rawGit('remote', 'add', 'origin', '/nowhere/x.git');
        expect(await git.remoteUrl(repo.path, 'origin')).toBe('/nowhere/x.git');
      },
    },
    {
      name: 'switchNewBranch writes to',
      act: async () => {
        await git.switchNewBranch(repo.path, '10db/hook-0a1b2c3d', 'main');
        expect(rawGit('branch', '--show-current')).toBe('10db/hook-0a1b2c3d');
      },
    },
    {
      name: 'switchBack writes to',
      act: async () => {
        const place = await git.switchNewBranch(repo.path, '10db/hook-0a1b2c3d', 'main');
        if (place === null) throw new Error('a place expected');
        expect(await git.switchBack(repo.path, '10db/hook-0a1b2c3d', place)).toEqual({
          kind: 'switched',
        });
        expect(rawGit('branch', '--show-current')).toBe('main');
      },
    },
  ])('$name the repository it is given and leaves the other untouched', async ({ act }) => {
    const decoy = createDecoyRepo();
    try {
      const before = decoy.snapshot();
      for (const [name, value] of Object.entries(decoy.hookVariables)) vi.stubEnv(name, value);
      let failure: unknown;
      await act().catch((error: unknown) => {
        failure = error;
      });
      expect(decoy.snapshot()).toEqual(before);
      expect(failure).toBeUndefined();
    } finally {
      decoy.cleanup();
    }
  });
});

describe('diffSince', () => {
  const commitAll = (message: string) => {
    rawGit('add', '-A');
    rawGit('commit', '-q', '-m', message);
  };
  const headOf = () => rawGit('rev-parse', 'HEAD');

  it('is empty when nothing changed since the base, and returns the diff and numstat from the base to HEAD', async () => {
    expect(await git.diffSince(repo.path, headOf(), headOf(), 1024)).toEqual({
      diff: '',
      truncated: false,
      files: [],
    });
    const base = rawGit('rev-parse', 'HEAD');
    write('a.txt', 'one\ntwo\n');
    writeFileSync(join(repo.path, 'blob.bin'), Buffer.from([0, 1, 2, 3, 0, 255]));
    commitAll('add files');

    const changes = await git.diffSince(repo.path, base, headOf(), 512 * 1024);

    expect(changes.truncated).toBe(false);
    expect(changes.diff).toContain('diff --git a/a.txt b/a.txt');
    expect(changes.diff).toContain('+two');
    expect([...changes.files].sort((x, y) => x.path.localeCompare(y.path))).toEqual([
      { path: 'a.txt', added: 2, removed: 0 },
      { path: 'blob.bin', added: null, removed: null },
    ]);
  });

  it('diffs only the paths named, or every path but those, of any number, each path read as it is spelled', async () => {
    const base = rawGit('rev-parse', 'HEAD');
    write('a.txt', 'a\n');
    // A name that reads as a glob: matched as spelled, never as a pattern.
    write('b *.txt', 'b\n');
    write('c.txt', 'c\n');
    commitAll('three files');
    const ROWS = [
      {
        name: 'only the paths named',
        paths: { only: ['a.txt', 'b *.txt'] },
        has: ['a.txt', 'b *.txt'],
      },
      {
        name: 'every path but those named',
        paths: { except: ['a.txt'] },
        has: ['b *.txt', 'c.txt'],
      },
      {
        // Some 3 MB of names: more than one command line holds, on macOS and Linux alike.
        name: 'only the paths named, of more than a command line holds',
        paths: {
          only: [
            'a.txt',
            ...Array.from({ length: 30_000 }, (_, n) => `gone/${'d'.repeat(90)}/${String(n)}.txt`),
          ],
        },
        has: ['a.txt'],
      },
      {
        name: 'every path but those named, of more than a command line holds',
        paths: {
          except: [
            'a.txt',
            ...Array.from({ length: 30_000 }, (_, n) => `gone/${'d'.repeat(90)}/${String(n)}.txt`),
          ],
        },
        has: ['b *.txt', 'c.txt'],
      },
    ];
    for (const { name, paths, has } of ROWS) {
      const changes = await git.diffSince(repo.path, base, headOf(), 512 * 1024, paths);
      expect.soft(changes.files.map((f) => f.path).sort(), name).toEqual(has);
      expect.soft(changes.diff.match(/^diff --git /gm), name).toHaveLength(has.length);
    }
  });

  it('reads named files in the order it counts them, the text cut where the budget runs out', async () => {
    const base = rawGit('rev-parse', 'HEAD');
    // Enough files that their names are read in several turns.
    const names = Array.from({ length: 450 }, (_, n) => `f-${String(n).padStart(3, '0')}.txt`);
    for (const name of names) write(name, `${name}\n`);
    commitAll('many files');

    const whole = await git.diffSince(repo.path, base, headOf(), 512 * 1024);
    const named = await git.diffSince(repo.path, base, headOf(), 512 * 1024, { only: names });
    const cut = await git.diffSince(repo.path, base, headOf(), 20_000, { only: names });

    expect(named).toEqual(whole);
    expect(cut.truncated).toBe(true);
    expect(cut.files).toEqual(whole.files);
    expect(whole.diff.startsWith(cut.diff)).toBe(true);
  });

  it('caps the diff at the byte limit, on a character boundary, and flags it', async () => {
    const base = rawGit('rev-parse', 'HEAD');
    write('big.txt', `${'é'.repeat(2000)}\n`);
    write('other.txt', 'x\n');
    commitAll('big');

    const changes = await git.diffSince(repo.path, base, headOf(), 1001);

    expect(changes.truncated).toBe(true);
    expect(Buffer.byteLength(changes.diff)).toBeLessThanOrEqual(1001);
    expect(changes.diff).not.toContain('�');
    // The counts cover every file even when the text was cut.
    expect(changes.files.map((f) => f.path).sort()).toEqual(['big.txt', 'other.txt']);
  });

  // The plumbing diff already ignores diff drivers it was not asked for; the flags are a second layer.
  it('does not run a textconv driver or an external diff program', async () => {
    const base = rawGit('rev-parse', 'HEAD');
    const textconvMark = join(repo.path, '..', `textconv-ran-${String(process.pid)}`);
    const externalMark = join(repo.path, '..', `external-ran-${String(process.pid)}`);
    write('.gitattributes', '*.dat diff=evil\n');
    write('f.dat', 'payload\n');
    commitAll('add dat');
    rawGit('config', 'diff.evil.textconv', `sh -c 'touch ${textconvMark}; cat' --`);
    rawGit('config', 'diff.external', `sh -c 'touch ${externalMark}' --`);
    write('f.dat', 'changed\n');
    commitAll('change dat');

    const changes = await git.diffSince(repo.path, base, headOf(), 512 * 1024);

    expect(changes.diff).toContain('+changed');
    expect(existsSync(textconvMark)).toBe(false);
    expect(existsSync(externalMark)).toBe(false);
  });

  it('diffs the base against the given head, not the checkout head', async () => {
    const base = headOf();
    write('one.txt', 'one\n');
    commitAll('one');
    const middle = headOf();
    write('two.txt', 'two\n');
    commitAll('two');

    const changes = await git.diffSince(repo.path, base, middle, 512 * 1024);

    expect(changes.files.map((f) => f.path)).toEqual(['one.txt']);
    expect(changes.diff).not.toContain('two.txt');
  });

  it('reads a diff over the output limit without failing, and stops at the cap', async () => {
    const base = headOf();
    const line = `${'x'.repeat(78)}\n`;
    write('huge.txt', line.repeat(Math.ceil((70 * 1024 * 1024) / line.length)));
    commitAll('huge');

    const changes = await git.diffSince(repo.path, base, headOf(), 4096);

    expect(changes.truncated).toBe(true);
    expect(Buffer.byteLength(changes.diff)).toBeLessThanOrEqual(4096);
    expect(changes.diff).toContain('diff --git a/huge.txt b/huge.txt');
    expect(changes.files).toEqual([
      { path: 'huge.txt', added: Math.ceil((70 * 1024 * 1024) / line.length), removed: 0 },
    ]);
  }, 60_000);

  it('is not changed by checkout config: prefixes, context, an order file or core.quotePath', async () => {
    write('c.txt', '1\n2\n3\n4\n5\n6\n7\n');
    commitAll('c');
    const changed = headOf();
    write('c.txt', '1\n2\n3\nfour\n5\n6\n7\n');
    commitAll('c2');
    const unconfigured = await git.diffSince(repo.path, changed, headOf(), 512 * 1024);
    expect(unconfigured.diff).toContain('--- a/c.txt\n+++ b/c.txt');
    for (const [key, value] of [
      ['diff.noprefix', 'true'],
      ['diff.mnemonicPrefix', 'true'],
      ['diff.srcPrefix', 'before/'],
      ['diff.dstPrefix', 'after/'],
      ['diff.context', '0'],
    ] as const) {
      rawGit('config', key, value);
      expect
        .soft(await git.diffSince(repo.path, changed, headOf(), 512 * 1024), key)
        .toEqual(unconfigured);
      rawGit('config', '--unset', key);
    }

    fresh();
    const base = headOf();
    write('a.txt', 'a\n');
    write('z.txt', 'z\n');
    commitAll('two files');
    const plain = await git.diffSince(repo.path, base, headOf(), 512 * 1024);
    write('order', 'z.txt\na.txt\n');
    rawGit('config', 'diff.orderFile', join(repo.path, 'order'));

    expect
      .soft(await git.diffSince(repo.path, base, headOf(), 512 * 1024), 'diff.orderFile')
      .toEqual(plain);

    // A path with a space and a newline shows the same whatever core.quotePath says.
    fresh();
    const before = headOf();
    write('sp ace\nline é.txt', 'x\n');
    commitAll('odd name');
    const quoted = await git.diffSince(repo.path, before, headOf(), 512 * 1024);
    rawGit('config', 'core.quotePath', 'false');
    expect
      .soft(await git.diffSince(repo.path, before, headOf(), 512 * 1024), 'core.quotePath')
      .toEqual(quoted);
    expect
      .soft(
        quoted.files.map((f) => f.path),
        'core.quotePath',
      )
      .toEqual(['sp ace\nline é.txt']);
  });

  it('runs no program a submodule names when diff.submodule asks for the submodule diff', async () => {
    const mark = join(repo.path, '..', `submodule-diff-ran-${String(process.pid)}`);
    mkdirSync(join(repo.path, 'sub'));
    const inSub = (...args: string[]) =>
      execFileSync('git', ['-C', join(repo.path, 'sub'), ...args], {
        env: isolatedGitEnv(),
        stdio: ['ignore', 'pipe', 'pipe'],
      })
        .toString()
        .trim();
    inSub('init', '-q');
    inSub('config', 'user.name', 'T');
    inSub('config', 'user.email', 't@example.com');
    inSub('config', 'commit.gpgsign', 'false');
    inSub('config', 'maintenance.auto', 'false');
    inSub('config', 'gc.auto', '0');
    writeFileSync(join(repo.path, 'sub', 's.txt'), 's1\n');
    inSub('add', 's.txt');
    inSub('commit', '-q', '-m', 's1');
    const first = inSub('rev-parse', 'HEAD');
    rawGit('update-index', '--add', '--cacheinfo', `160000,${first},sub`);
    rawGit('commit', '-q', '-m', 'add gitlink');
    const base = headOf();
    writeFileSync(join(repo.path, 'sub', 's.txt'), 's2\n');
    inSub('add', 's.txt');
    inSub('commit', '-q', '-m', 's2');
    rawGit('update-index', '--cacheinfo', `160000,${inSub('rev-parse', 'HEAD')},sub`);
    rawGit('commit', '-q', '-m', 'bump gitlink');
    rawGit('config', 'diff.submodule', 'diff');
    inSub('config', 'diff.external', `sh -c 'touch ${mark}' --`);

    const changes = await git.diffSince(repo.path, base, headOf(), 512 * 1024);

    expect(changes.diff).toContain('Subproject commit');
    expect(existsSync(mark)).toBe(false);
  });
});
