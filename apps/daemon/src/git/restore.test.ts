import { execFileSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTempRepo, isolatedGitEnv, tempDir, type TempDir } from '../../test/fixtures';
import { createGit } from './index';

// Workbench spec §5.4: a take-out puts a page's files back, each hashed again just before it is
// written; a later pass merges kept work back three ways; an Abandon points HEAD home and refreshes
// the folder's index, all without a file written behind the builder's back.

const git = createGit();
let repo: TempDir;
let start: string;

beforeEach(() => {
  repo = createTempRepo();
  write('src/a.ts', 'a\n');
  write('src/b.ts', 'one\ntwo\nthree\nfour\nfive\n');
  write('src/run.sh', '#!/bin/sh\n');
  chmodSync(join(repo.path, 'src/run.sh'), 0o755);
  rawGit('add', '-A');
  rawGit('commit', '-q', '-m', 'Start');
  start = rawGit('rev-parse', 'HEAD');
});
afterEach(() => {
  repo.cleanup();
});

const rawGit = (...args: string[]) =>
  execFileSync('git', ['-C', repo.path, ...args], {
    env: isolatedGitEnv(),
    stdio: ['ignore', 'pipe', 'pipe'],
  })
    .toString()
    .trim();

function write(rel: string, text: string): void {
  const file = join(repo.path, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}
const read = (rel: string) => readFileSync(join(repo.path, rel), 'utf8');
const blobOf = (rel: string) => rawGit('hash-object', rel);

describe('restoreFiles', () => {
  it('writes each file as its commit has it once, removes one the commit lacks, and leaves one that changed since it was hashed or is now a directory', async () => {
    write('src/a.ts', 'a, by the task\n');
    write('src/new.ts', 'added by the task\n');
    write('src/b.ts', 'b, by the task\n');
    unlinkSync(join(repo.path, 'src/run.sh'));
    const expect_ = [
      { path: 'src/a.ts', blob: blobOf('src/a.ts') },
      { path: 'src/new.ts', blob: blobOf('src/new.ts') },
      { path: 'src/run.sh', blob: null },
      // Hashed, then written again before the restore reached it.
      { path: 'src/b.ts', blob: blobOf('src/b.ts') },
    ];
    write('src/b.ts', 'b, written again by the builder\n');

    const done = await git.restoreFiles(
      repo.path,
      ['src/a.ts', 'src/b.ts', 'src/new.ts', 'src/run.sh'].map((path) => ({ path, from: start })),
      expect_,
    );

    expect(done).toEqual({ written: ['src/a.ts', 'src/new.ts', 'src/run.sh'], left: ['src/b.ts'] });
    expect(read('src/a.ts')).toBe('a\n');
    expect(existsSync(join(repo.path, 'src/new.ts'))).toBe(false);
    expect(read('src/run.sh')).toBe('#!/bin/sh\n');
    expect(statSync(join(repo.path, 'src/run.sh')).mode & 0o111).not.toBe(0);
    expect(read('src/b.ts')).toBe('b, written again by the builder\n');
    // Nothing but the files: HEAD and the folder's own index are as they were.
    expect(rawGit('rev-parse', 'HEAD')).toBe(start);
    expect(rawGit('diff', '--cached', '--name-only')).toBe('');

    // It writes nothing twice: a file already as asked is done, whatever it was expected to hold.
    expect(
      await git.restoreFiles(
        repo.path,
        [{ path: 'src/a.ts', from: start }],
        [{ path: 'src/a.ts', blob: 'f'.repeat(40) }],
      ),
    ).toEqual({ written: ['src/a.ts'], left: [] });

    // It leaves a path that is now a directory, ignored files and all, rather than writing over it:
    // the kept commit deleted src/a.ts; the builder has since made a directory there.
    write('.gitignore', '.env\n');
    unlinkSync(join(repo.path, 'src/a.ts'));
    write('src/a.ts/.env', 'SECRET=1\n');
    expect(
      await git.restoreFiles(
        repo.path,
        [{ path: 'src/a.ts', from: start }],
        [{ path: 'src/a.ts', blob: null }],
      ),
    ).toEqual({ written: [], left: ['src/a.ts'] });
    expect(read('src/a.ts/.env')).toBe('SECRET=1\n');
  });
});

describe('restoreAllFiles', () => {
  // Value: protects=a set-aside puts a copy's files back all or none; fails_when=one file changed after
  // its copy and the others are reverted anyway, leaving the copy half reverted; why_new=escaped bug
  // (review of the ship's set-aside), recovery/data loss; no_claim=the kept copies themselves.
  it('puts nothing back when one file changed after it was hashed, and every file once none has', async () => {
    write('src/a.ts', 'a, uncommitted\n');
    write('src/new.ts', 'new, uncommitted\n');
    const expect1 = [
      { path: 'src/a.ts', blob: blobOf('src/a.ts') },
      { path: 'src/new.ts', blob: blobOf('src/new.ts') },
    ];
    write('src/new.ts', 'new, changed after it was hashed\n');

    expect(await git.restoreAllFiles(repo.path, start, expect1)).toBe(false);
    expect(read('src/a.ts')).toBe('a, uncommitted\n');
    expect(read('src/new.ts')).toBe('new, changed after it was hashed\n');

    const expect2 = [
      { path: 'src/a.ts', blob: blobOf('src/a.ts') },
      { path: 'src/new.ts', blob: blobOf('src/new.ts') },
    ];
    expect(await git.restoreAllFiles(repo.path, start, expect2)).toBe(true);
    expect(read('src/a.ts')).toBe('a\n');
    expect(existsSync(join(repo.path, 'src/new.ts'))).toBe(false);
  });
});

describe('mergeFileBack', () => {
  it('merges kept work into a file that changed since, three ways from the commit it was kept on, and leaves one that does not merge as it is', async () => {
    write('src/b.ts', 'one\ntwo, kept\nthree\nfour\nfive\n');
    rawGit('add', 'src/b.ts');
    rawGit('commit', '-q', '-m', 'Kept');
    const kept = rawGit('rev-parse', 'HEAD');
    rawGit('reset', '-q', '--hard', start);
    const mergeBack = () =>
      git.mergeFileBack({ repo: repo.path, path: 'src/b.ts', base: start, theirs: kept });

    write('src/b.ts', 'one\ntwo\nthree\nfour\nfive, on disk\n');
    expect(await mergeBack()).toBe('merged');
    expect(read('src/b.ts')).toBe('one\ntwo, kept\nthree\nfour\nfive, on disk\n');

    write('src/b.ts', 'one\ntwo, on disk\nthree\nfour\nfive\n');
    expect(await mergeBack()).toBe('conflict');
    expect(read('src/b.ts')).toBe('one\ntwo, on disk\nthree\nfour\nfive\n');
  });
});

describe('putBackFiles', () => {
  // Value: protects=a put-back never writes or removes a file through a folder swapped for a link
  // after it was planned; fails_when=a write or removal follows a path the daemon resolves itself,
  // after other processes ran; why_new=sandbox integrity and git worktrees (core); no_claim=every
  // other writer of the folder.
  it('removes nothing outside the checkout when a folder on the way becomes a link after planning', async () => {
    rawGit('rm', '-q', 'src/b.ts');
    rawGit('commit', '-q', '-m', 'Kept');
    const kept = rawGit('rev-parse', 'HEAD');
    rawGit('reset', '-q', '--hard', start);
    const outside = tempDir('outside');
    const tools = tempDir('tools');
    try {
      writeFileSync(join(outside.path, 'b.ts'), 'outside\n');
      // The git the daemon runs swaps src for a link to the outside folder once the put-back has
      // planned (its second ls-files), as an agent working in the folder could.
      const realGit = join(rawGit('--exec-path'), 'git');
      const wrapper = join(tools.path, 'git');
      const count = join(tools.path, 'count');
      writeFileSync(
        wrapper,
        [
          '#!/bin/sh',
          'case " $* " in *" ls-files "*)',
          `  n=$(cat '${count}' 2>/dev/null || echo 0); n=$((n + 1)); echo "$n" > '${count}'`,
          `  if [ "$n" = 2 ]; then mv '${join(repo.path, 'src')}' '${join(repo.path, 'src-moved')}' && ln -s '${outside.path}' '${join(repo.path, 'src')}'; fi;;`,
          'esac',
          `exec '${realGit}' "$@"`,
          '',
        ].join('\n'),
      );
      chmodSync(wrapper, 0o755);
      const swapping = createGit({ bin: wrapper });

      await swapping.putBackFiles({
        repo: repo.path,
        base: start,
        theirs: kept,
        files: [{ path: 'src/b.ts', asLeft: blobOf('src/b.ts') }],
      });

      expect(lstatSync(join(repo.path, 'src')).isSymbolicLink()).toBe(true);
      expect(readFileSync(join(outside.path, 'b.ts'), 'utf8')).toBe('outside\n');
    } finally {
      outside.cleanup();
      tools.cleanup();
    }
  });
});

describe('pointHeadAt', () => {
  it('points HEAD at the other branch only when both are at the commit, and writes no file', async () => {
    rawGit('branch', '10db/pass-abc123');
    rawGit('symbolic-ref', 'HEAD', 'refs/heads/10db/pass-abc123');
    write('src/a.ts', 'dirt\n');
    const point = () =>
      git.pointHeadAt({ repo: repo.path, from: '10db/pass-abc123', to: 'main', sha: start });

    expect(await point()).toBe(true);
    expect(rawGit('symbolic-ref', 'HEAD')).toBe('refs/heads/main');
    expect(read('src/a.ts')).toBe('dirt\n');

    // A branch that moved, or a HEAD on neither, is left as it is.
    rawGit('symbolic-ref', 'HEAD', 'refs/heads/10db/pass-abc123');
    rawGit(
      'update-ref',
      'refs/heads/main',
      rawGit('commit-tree', '-p', start, '-m', 'x', `${start}^{tree}`),
    );
    expect(await point()).toBe(false);
    expect(rawGit('symbolic-ref', 'HEAD')).toBe('refs/heads/10db/pass-abc123');
  });
});

describe('refreshIndex', () => {
  it("refreshes the folder's own index for a file 10db put back as it was", async () => {
    const indexed = () => /mtime: (\d+):/.exec(rawGit('ls-files', '--debug', 'src/a.ts'))?.[1];
    // Put back with the same bytes and a later time, as a restore writes it.
    write('src/a.ts', 'a\n');
    const later = new Date(Date.now() + 120_000);
    utimesSync(join(repo.path, 'src/a.ts'), later, later);
    expect(indexed()).not.toBe(String(Math.floor(later.getTime() / 1000)));

    write('src/b.ts', 'one\ntwo\nthree\nfour\nfive\n');
    utimesSync(join(repo.path, 'src/b.ts'), later, later);
    const stale = /mtime: (\d+):/.exec(rawGit('ls-files', '--debug', 'src/b.ts'))?.[1];

    expect(await git.refreshIndex(repo.path, ['src/a.ts', 'src/gone.ts'])).toBe(true);
    expect(indexed()).toBe(String(Math.floor(later.getTime() / 1000)));
    // Only the paths named: another file's entry is left for the builder's own git.
    expect(/mtime: (\d+):/.exec(rawGit('ls-files', '--debug', 'src/b.ts'))?.[1]).toBe(stale);
  });
});

describe('switchBack keeping changes', () => {
  it('switches with uncommitted changes the switch does not write, and refuses naming one it would', async () => {
    rawGit('switch', '-q', '-c', 'other');
    write('src/b.ts', 'one\ntwo\nthree\nfour\nfive\nsix\n');
    rawGit('commit', '-q', '-am', 'Other');
    const other = rawGit('rev-parse', 'HEAD');
    rawGit('switch', '-q', 'main');
    write('src/a.ts', 'a, uncommitted\n');
    const toOther = () =>
      git.switchBack(repo.path, 'main', { branch: 'other', sha: other }, { keepChanges: true });

    expect(await toOther()).toEqual({ kind: 'switched' });
    expect(rawGit('symbolic-ref', '--short', 'HEAD')).toBe('other');
    expect(read('src/a.ts')).toBe('a, uncommitted\n');
    expect(read('src/b.ts')).toBe('one\ntwo\nthree\nfour\nfive\nsix\n');

    rawGit('switch', '-q', 'main');
    write('src/b.ts', 'b, uncommitted\n');
    expect(await toOther()).toEqual({ kind: 'dirty', paths: ['src/b.ts'] });
    expect(rawGit('symbolic-ref', '--short', 'HEAD')).toBe('main');
    expect(read('src/b.ts')).toBe('b, uncommitted\n');
  });
});
