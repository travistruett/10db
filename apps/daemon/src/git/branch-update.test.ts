import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTempRepoWithOrigin, gitIn, NETWORK_ENV, writeIn } from '../../test/fixtures';
import { branchBase } from '../chat';
import { createGit } from './index';

// A session merges its base into its own branch on a real repository: what conflicts waits in the files, a
// resolved merge is committed whole, and one called off leaves the branch as it was.

const git = createGit();
const BASE = 'refs/remotes/origin/main';
const MESSAGE = 'Merge main into topic';
let pair: ReturnType<typeof createTempRepoWithOrigin>;
let repo: string;

const rg = (...args: string[]) => gitIn(repo, ...args);
const read = (path: string) => readFileSync(join(repo, path), 'utf8');
const update = () => git.updateBranch(repo, { branch: 'topic', from: BASE, message: MESSAGE });
const commit = (message: string, opts: { paths?: string[]; keep?: string[] } = {}) =>
  git.commitInFolder(repo, {
    message,
    finishesUpdate: { keep: opts.keep ?? [] },
    ...(opts.paths && { paths: opts.paths }),
  });
/** Past the size 10db reads a file whole at. */
const lockfile = (version: string) => `version: ${version}\n${'entry: 1\n'.repeat(150_000)}`;
/** A file that shows a conflict in its own words, on every branch. */
const guide = (line: string) =>
  `${line}\n\n<<<<<<< HEAD\nyours\n=======\nmine\n>>>>>>> their-branch\n`;

/**
 * `topic` and origin's `main` with files changed on both (a text file, a big one, a binary one and one with markers of
 * its own), one deleted on `topic`, one that is a folder on `main`, and one only `main` adds.
 */
beforeEach(async () => {
  pair = createTempRepoWithOrigin();
  repo = pair.repo.path;
  writeIn(repo, 'shared.txt', 'one\ntwo\nthree\n');
  writeIn(repo, 'gone.txt', 'kept by main\n');
  writeIn(repo, 'lock.yaml', lockfile('1'));
  writeIn(repo, 'logo.png', '\0logo');
  writeIn(repo, 'guide.md', guide('start'));
  rg('add', '.');
  rg('commit', '-qm', 'start');
  rg('switch', '-qc', 'topic');
  writeIn(repo, 'shared.txt', 'one\nours\nthree\n');
  writeIn(repo, 'own.txt', 'own\n');
  writeIn(repo, 'lock.yaml', lockfile('ours'));
  writeIn(repo, 'logo.png', '\0our logo');
  writeIn(repo, 'guide.md', guide('ours'));
  writeIn(repo, 'thing', 'a file here\n');
  rg('rm', '-q', 'gone.txt');
  rg('add', '.');
  rg('commit', '-qm', 'topic work');
  rg('switch', '-q', 'main');
  writeIn(repo, 'shared.txt', 'one\ntheirs\nthree\n');
  writeIn(repo, 'gone.txt', 'changed by main\n');
  writeIn(repo, 'lock.yaml', lockfile('theirs'));
  writeIn(repo, 'logo.png', '\0their logo');
  writeIn(repo, 'guide.md', guide('theirs'));
  writeIn(repo, 'thing/inner.txt', 'a folder there\n');
  writeIn(repo, '.env.fixture', 'BASE=1\n');
  rg('add', '.');
  rg('commit', '-qm', 'main work');
  rg('push', '-q', 'origin', 'main');
  rg('switch', '-q', 'topic');
  await git.fetch(repo, 'main', { env: NETWORK_ENV, timeoutMs: 20_000 });
});
afterEach(() => {
  pair.cleanup();
});

describe('a merge of the base that conflicts', () => {
  it('waits in the files, is committed only once resolved, and never counts the base as the session’s', async () => {
    const recorded = rg('merge-base', 'topic', BASE);
    const incoming = rg('rev-parse', BASE);
    const own = rg('rev-parse', 'topic');
    const base = () => branchBase(git, { root: repo, tip: 'HEAD', recorded, baseRef: BASE });
    expect(await base()).toEqual({ base: recorded, merging: false });

    const result = await update();
    expect(result).toEqual({
      kind: 'conflicts',
      from: incoming,
      paths: ['gone.txt', 'guide.md', 'lock.yaml', 'logo.png', 'shared.txt', 'thing~HEAD'],
    });
    expect(read('shared.txt')).toMatch(/<<<<<<< [\s\S]*ours[\s\S]*theirs[\s\S]*>>>>>>> /);
    expect(rg('rev-parse', 'HEAD')).toBe(own);
    expect(await base()).toEqual({ base: incoming, merging: true });

    // Named in keep or not, a file that shows both sides is not done, whatever its size or its own words.
    await expect(commit(MESSAGE, { keep: ['lock.yaml'] })).rejects.toThrow(
      /conflict markers.*: guide\.md, lock\.yaml, shared\.txt\./,
    );
    writeIn(repo, 'shared.txt', 'one\nours and theirs\nthree\n');
    writeIn(repo, 'guide.md', guide('ours and theirs'));
    writeIn(repo, 'lock.yaml', lockfile('both'));
    await expect(commit(MESSAGE, { paths: ['shared.txt'] })).rejects.toThrow('committed whole');
    // One with no markers to show the choice is the session's to settle or to keep, never settled in silence.
    rmSync(join(repo, 'thing~HEAD'));
    await expect(commit(MESSAGE, { keep: ['gone.txt'] })).rejects.toThrow(
      /as the merge left them.*: logo\.png\./,
    );
    // The title row's Commit takes named files, so it never finishes a merge.
    await expect(
      git.commitInFolder(repo, { message: MESSAGE, paths: ['shared.txt'] }),
    ).rejects.toThrow('in progress');
    expect(rg('rev-parse', 'HEAD')).toBe(own);

    writeIn(repo, 'fix.txt', 'needed by the merge\n');
    const done = await commit(MESSAGE, { keep: ['gone.txt', 'logo.png'] });
    expect(done).toEqual({ sha: rg('rev-parse', 'HEAD'), merged: incoming });
    expect(rg('log', '-1', '--format=%P')).toBe(`${own} ${incoming}`);
    expect(rg('status', '--porcelain')).toBe('');
    expect(rg('show', 'HEAD:shared.txt')).toBe('one\nours and theirs\nthree');
    expect(rg('show', 'HEAD:gone.txt')).toBe('changed by main');
    expect(rg('show', 'HEAD:fix.txt')).toBe('needed by the merge');
    expect(rg('ls-tree', '-r', '--name-only', 'HEAD')).not.toContain('thing~');
    expect(await base()).toEqual({ base: incoming, merging: false });
    expect(await update()).toEqual({ kind: 'up_to_date', from: incoming });
  });

  it('starts only from a clean branch, and called off puts it back as it was', async () => {
    const own = rg('rev-parse', 'topic');
    writeIn(repo, 'draft.txt', 'not committed\n');
    await expect(update()).rejects.toThrow(/nothing uncommitted.*draft\.txt/);
    expect(existsSync(join(repo, '.git', 'MERGE_HEAD'))).toBe(false);
    expect(read('draft.txt')).toBe('not committed\n');
    rg('add', 'draft.txt');
    rg('commit', '-qm', 'draft');
    const head = rg('rev-parse', 'HEAD');
    expect(head).not.toBe(own);

    await update();
    writeIn(repo, 'shared.txt', 'half resolved\n');
    await expect(git.cancelUpdate(repo, { branch: 'other' })).rejects.toThrow('not started by');
    await git.cancelUpdate(repo, { branch: 'topic' });
    expect(rg('rev-parse', 'HEAD')).toBe(head);
    expect(rg('status', '--porcelain')).toBe('');
    expect(read('shared.txt')).toBe('one\nours\nthree\n');
    expect(existsSync(join(repo, 'gone.txt'))).toBe(false);
  });

  it('leaves alone a merge someone else started, and a branch that is not the session’s', async () => {
    await expect(
      git.updateBranch(repo, { branch: 'main', from: BASE, message: MESSAGE }),
    ).rejects.toThrow('not main');
    // The builder's own merge brings in the same commit, over work a reset would lose.
    await update();
    rg('merge', '--abort');
    writeIn(repo, 'own.txt', 'work in hand\n');
    expect(() => rg('merge', '--no-edit', BASE)).toThrow();
    await expect(git.cancelUpdate(repo, { branch: 'topic' })).rejects.toThrow('not started by');
    await expect(commit(MESSAGE)).rejects.toThrow('in progress');
    await expect(update()).rejects.toThrow('in progress');
    expect(read('own.txt')).toBe('work in hand\n');
  });
});
