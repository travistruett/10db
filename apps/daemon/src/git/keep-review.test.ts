import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { mintId } from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTempRepo, isolatedGitEnv, tempDir, type TempDir } from '../../test/fixtures';
import { createGit, lockedOwner, reviewWorktreeLock, type Git } from './index';

// Review loop spec §3.3: a link builds the review commit, the pass branch's tip with a page's kept files
// and the shared changes it needs laid on, kept at its own ref, and builds it in a detached worktree.

const BRANCH = '10db/polish-abc123';
const LINK = mintId('ReviewLink');
const REF = `refs/10db/review/${LINK}/1`;
let repo: TempDir;
let root: TempDir;
let git: Git;

beforeEach(() => {
  repo = createTempRepo();
  root = tempDir('worktrees');
  git = createGit({ worktreeRoot: root.path });
});
afterEach(() => {
  repo.cleanup();
  root.cleanup();
});

const raw = (...args: string[]) =>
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

/** Commits `files` on `branch` (made from `from` when new) and answers the commit. */
function commitOn(branch: string, from: string, files: Record<string, string | null>): string {
  raw('switch', '-q', '-C', branch, from);
  for (const [path, text] of Object.entries(files))
    if (text === null) raw('rm', '-q', path);
    else {
      write(path, text);
      raw('add', path);
    }
  raw('commit', '-q', '-m', `on ${branch}`);
  return raw('rev-parse', 'HEAD');
}

const show = (rev: string, path: string) => raw('show', `${rev}:${path}`);
const names = (rev: string) => raw('ls-tree', '-r', '--name-only', rev).split('\n');

describe('keepReview', () => {
  it("lays each layer on the tip's tree in order, touching no file, index, HEAD or branch, and keeps the tree for a detached worktree after the layers' refs go", async () => {
    write('a.txt', 'a\n');
    write('gone.txt', 'gone\n');
    write('shared.ts', 'shared\n');
    write('page.tsx', 'page\n');
    raw('add', '-A');
    raw('commit', '-q', '-m', 'Base');
    const start = raw('rev-parse', 'HEAD');
    // Two shared changes on a chain, and a page's kept commit made on the tip as it was then.
    const one = commitOn('chain', start, { 'shared.ts': 'shared 1\n', 'chain.ts': 'chain\n' });
    const two = commitOn('chain', one, { 'shared.ts': 'shared 2\n' });
    const kept = commitOn('kept', start, {
      'page.tsx': 'page, kept\n',
      'new.tsx': 'new\n',
      'gone.txt': null,
      'a.txt': 'a, as the kept commit saw it\n',
    });
    // The tip moved on since the keep, and the folder is on another branch with an edit of its own.
    const tip = commitOn(BRANCH, start, { 'a.txt': 'a, landed\n' });
    raw('switch', '-q', 'main');
    raw('branch', '-q', '-D', 'chain', 'kept');
    raw('update-ref', 'refs/10db/passes/pas_1/shared', two);
    raw('update-ref', 'refs/10db/passes/pas_1/tsk_1', kept);
    write('a.txt', 'a, typed in the folder\n');
    const folder = () =>
      [
        raw('symbolic-ref', 'HEAD'),
        raw('rev-parse', 'HEAD', BRANCH),
        raw('ls-files', '-s'),
        raw('status', '--porcelain'),
        readFileSync(join(repo.path, 'a.txt'), 'utf8'),
      ].join('\n');
    const before = folder();
    const hookRan = join(root.path, 'hook-ran');
    const hook = join(repo.path, '.git', 'hooks', 'post-checkout');
    mkdirSync(dirname(hook), { recursive: true });
    writeFileSync(hook, `#!/bin/sh\ntouch '${hookRan}'\n`);
    chmodSync(hook, 0o755);

    const made = await git.keepReview({
      repo: repo.path,
      branch: BRANCH,
      ref: REF,
      layers: [
        { from: one, paths: ['shared.ts', 'chain.ts'] },
        { from: two, paths: ['shared.ts'] },
        { from: kept, paths: ['page.tsx', 'new.tsx', 'gone.txt'] },
      ],
      message: 'Review of Settings',
    });

    expect(made.base).toBe(tip);
    expect(raw('rev-parse', `${made.sha}^`)).toBe(tip);
    expect(raw('rev-parse', REF)).toBe(made.sha);
    expect(names(made.sha).sort()).toEqual([
      'README.md',
      'a.txt',
      'chain.ts',
      'new.tsx',
      'page.tsx',
      'shared.ts',
    ]);
    expect(show(made.sha, 'a.txt')).toBe('a, landed');
    expect(show(made.sha, 'shared.ts')).toBe('shared 2');
    expect(show(made.sha, 'page.tsx')).toBe('page, kept');
    expect(folder()).toBe(before);
    // A second call answers the ref as it is, whatever it is given.
    const again = await git.keepReview({
      repo: repo.path,
      branch: BRANCH,
      ref: REF,
      layers: [],
      message: 'Review of Settings',
    });
    expect(again).toEqual(made);

    // The layers' refs go and git collects what nothing else holds: the review ref keeps the tree.
    await git.deleteKeptRef(repo.path, 'refs/10db/passes/pas_1/tsk_1');
    await git.deleteKeptRef(repo.path, 'refs/10db/passes/pas_1/shared');
    raw('reflog', 'expire', '--expire=now', '--all');
    raw('gc', '-q', '--prune=now');
    expect(() => raw('cat-file', '-e', kept)).toThrow();
    const path = join(root.path, `review-${LINK}-1`);
    const head = await git.addDetachedWorktree({
      repo: repo.path,
      path,
      commit: made.sha,
      lockReason: reviewWorktreeLock(LINK),
    });

    expect(head).toBe(made.sha);
    expect(readFileSync(join(path, 'page.tsx'), 'utf8')).toBe('page, kept\n');
    expect(readFileSync(join(path, 'shared.ts'), 'utf8')).toBe('shared 2\n');
    expect(existsSync(join(path, 'gone.txt'))).toBe(false);
    const entry = (await git.listWorktrees(repo.path)).find((e) => e.head === made.sha);
    expect(entry && { branch: entry.branch, owner: lockedOwner(entry) }).toEqual({
      branch: null,
      owner: { kind: 'review', id: LINK },
    });
    expect(existsSync(hookRan)).toBe(false);
    expect(folder()).toBe(before);

    expect(await git.removeWorktree(repo.path, path)).toBe('removed');
    await git.deleteKeptRef(repo.path, REF);
    expect(existsSync(path)).toBe(false);
    expect(await git.keptRefs(repo.path, 'refs/10db/review/')).toEqual([]);
  });
});
