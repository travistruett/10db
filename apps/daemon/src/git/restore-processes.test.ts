import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTempRepo, isolatedGitEnv, tempDir, type TempDir } from '../../test/fixtures';
import { createGit } from './index';

let repo: TempDir;
let tools: TempDir;

beforeEach(() => {
  repo = createTempRepo();
  tools = tempDir('tools');
});
afterEach(() => {
  repo.cleanup();
  tools.cleanup();
});

const rawGit = (...args: string[]) =>
  execFileSync('git', ['-C', repo.path, ...args], {
    env: isolatedGitEnv(),
    stdio: ['ignore', 'pipe', 'pipe'],
  })
    .toString()
    .trim();

describe('restoring many files', () => {
  // Value: protects=a restore holds the repository lock for a few git processes however many files it
  // writes; fails_when=a restore reads or stages each file with its own git call again; why_new=git
  // worktrees and recovery (core): 500 files took thousands of processes; no_claim=how long they take.
  it('takes a bounded number of git processes for 500 files', async () => {
    const paths = Array.from({ length: 500 }, (_, i) => `many/f${String(i)}.ts`);
    const writeAll = (text: string) => {
      for (const path of paths) writeFileSync(join(repo.path, path), `${text} ${path}\n`);
    };
    mkdirSync(join(repo.path, 'many'));
    writeAll('committed');
    rawGit('add', 'many');
    rawGit('commit', '-q', '-m', 'Many');
    const start = rawGit('rev-parse', 'HEAD');

    const log = join(tools.path, 'log');
    const wrapper = join(tools.path, 'git');
    writeFileSync(
      wrapper,
      `#!/bin/sh\necho >> '${log}'\nexec '${join(rawGit('--exec-path'), 'git')}' "$@"\n`,
    );
    chmodSync(wrapper, 0o755);
    const counting = createGit({ bin: wrapper });
    /** The git processes `run` took, and every path's blob as the folder had it before. */
    const processesOf = async (
      run: (expected: { path: string; blob: string | null }[]) => Promise<void>,
    ) => {
      writeAll('changed');
      const blobs = rawGit('hash-object', ...paths).split('\n');
      const expected = paths.map((path, i) => ({ path, blob: blobs[i] ?? null }));
      writeFileSync(log, '');
      await run(expected);
      expect(readFileSync(join(repo.path, 'many/f499.ts'), 'utf8')).toBe(
        'committed many/f499.ts\n',
      );
      expect(rawGit('status', '--porcelain')).toBe('');
      return readFileSync(log, 'utf8').length;
    };

    const all = await processesOf(async (expected) => {
      expect(await counting.restoreAllFiles(repo.path, start, expected)).toBe(true);
    });
    const each = await processesOf(async (expected) => {
      const entries = paths.map((path) => ({ path, from: start }));
      const done = await counting.restoreFiles(repo.path, entries, expected);
      expect(done.written).toHaveLength(paths.length);
    });

    expect(
      Math.max(all, each),
      `restoreAllFiles ${String(all)}, restoreFiles ${String(each)}`,
    ).toBeLessThan(40);
  });
});
