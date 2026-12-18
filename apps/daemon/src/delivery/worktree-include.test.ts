import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { copyIncludedFiles } from './worktree-include';

describe('copyIncludedFiles', () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) {
      rmSync(root, { recursive: true, force: true });
    }
  });

  function folders(): { from: string; to: string } {
    const root = mkdtempSync(join(tmpdir(), '10db-include-test-'));
    roots.push(root);
    const from = join(root, 'from');
    const to = join(root, 'to');
    mkdirSync(from);
    mkdirSync(to);
    return { from, to };
  }

  it('names a file it could not write and still copies the others', async () => {
    const { from, to } = folders();
    writeFileSync(join(from, 'a.env'), 'A=1\n');
    mkdirSync(join(from, 'locked'));
    writeFileSync(join(from, 'locked', 'b.env'), 'B=1\n');
    writeFileSync(join(from, 'z.env'), 'Z=1\n');
    mkdirSync(join(to, 'locked'));
    chmodSync(join(to, 'locked'), 0o500);
    try {
      const result = await copyIncludedFiles({
        from,
        to,
        files: ['a.env', 'locked/b.env', 'z.env'],
        signal: new AbortController().signal,
      });
      expect(result.copied).toBe(2);
      expect(result.failed.map((one) => one.file)).toEqual(['locked/b.env']);
      expect(existsSync(join(to, 'z.env'))).toBe(true);
    } finally {
      chmodSync(join(to, 'locked'), 0o700);
    }
  });

  it('throws the stop, not a failed file, when the signal is aborted', async () => {
    const { from, to } = folders();
    writeFileSync(join(from, 'a.env'), 'A=1\n');
    const stop = new AbortController();
    stop.abort();
    await expect(
      copyIncludedFiles({ from, to, files: ['a.env'], signal: stop.signal }),
    ).rejects.toThrow();
  });
});
