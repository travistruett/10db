import { existsSync, readFileSync, writeFileSync } from 'node:fs';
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
const commit = (message: string, paths?: string[]) =>
  git.commitInFolder(repo, { message, concludesMerge: true, ...(paths && { paths }) });

/** `topic` and origin's `main` with one file changed on both, one deleted on `topic`, and one only `main` adds. */
beforeEach(async () => {
  pair = createTempRepoWithOrigin();
  repo = pair.repo.path;
  writeIn(repo, 'shared.txt', 'one\ntwo\nthree\n');
  writeIn(repo, 'gone.txt', 'kept by main\n');
  rg('add', '.');
  rg('commit', '-qm', 'start');
  rg('switch', '-qc', 'topic');
  writeIn(repo, 'shared.txt', 'one\nours\nthree\n');
  writeIn(repo, 'own.txt', 'own\n');
  rg('rm', '-q', 'gone.txt');
  rg('add', '.');
  rg('commit', '-qm', 'topic work');
  rg('switch', '-q', 'main');
  writeIn(repo, 'shared.txt', 'one\ntheirs\nthree\n');
  writeIn(repo, 'gone.txt', 'changed by main\n');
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
      paths: expect.arrayContaining(['shared.txt', 'gone.txt']) as unknown,
    });
    expect(read('shared.txt')).toMatch(/<<<<<<< [\s\S]*ours[\s\S]*theirs[\s\S]*>>>>>>> /);
    expect(rg('rev-parse', 'HEAD')).toBe(own);
    expect(await base()).toEqual({ base: incoming, merging: true });

    await expect(commit(MESSAGE)).rejects.toThrow(/conflict markers.*shared\.txt/);
    writeIn(repo, 'shared.txt', 'one\nours and theirs\nthree\n');
    await expect(commit(MESSAGE, ['shared.txt'])).rejects.toThrow('committed whole');
    // The title row's Commit takes named files, so it never finishes a merge.
    await expect(
      git.commitInFolder(repo, { message: MESSAGE, paths: ['shared.txt'] }),
    ).rejects.toThrow('in progress');
    expect(rg('rev-parse', 'HEAD')).toBe(own);

    writeIn(repo, 'fix.txt', 'needed by the merge\n');
    await commit(MESSAGE);
    expect(rg('log', '-1', '--format=%P')).toBe(`${own} ${incoming}`);
    expect(rg('status', '--porcelain')).toBe('');
    expect(rg('show', 'HEAD:shared.txt')).toBe('one\nours and theirs\nthree');
    expect(rg('show', 'HEAD:gone.txt')).toBe('changed by main');
    expect(rg('show', 'HEAD:fix.txt')).toBe('needed by the merge');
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

  it('leaves alone a merge it did not start, and a branch that is not the session’s', async () => {
    await expect(
      git.updateBranch(repo, { branch: 'main', from: BASE, message: MESSAGE }),
    ).rejects.toThrow('not main');
    // Someone's own merge may have begun over work a reset would lose.
    writeFileSync(join(repo, '.git', 'MERGE_HEAD'), `${rg('rev-parse', BASE)}\n`);
    writeIn(repo, 'own.txt', 'work in hand\n');
    await expect(git.cancelUpdate(repo, { branch: 'topic' })).rejects.toThrow('not started by');
    await expect(update()).rejects.toThrow('in progress');
    expect(read('own.txt')).toBe('work in hand\n');
  });
});
