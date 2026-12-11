import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hooksFoldersOf } from './hooks-path';

describe("the folders of a repository's core.hooksPath", () => {
  let dir: string;

  beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), '10db-hooks-path-')));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('answers the folders inside the checkout or the main checkout, and no others', () => {
    const main = join(dir, 'repo');
    const lane = join(dir, 'lane');
    const commonDir = join(main, '.git');
    const cases: [string | null, string[]][] = [
      [null, []],
      ['', []],
      ['.githooks', ['.githooks']],
      ['./tools/hooks/', ['tools/hooks']],
      ['..hooks', ['..hooks']],
      [join(lane, '.githooks'), ['.githooks']],
      [join(main, '.githooks'), ['.githooks']],
      ['~/lane/.githooks', ['.githooks']],
      // Husky names its generated shims; the hooks people edit sit in the folder above.
      ['.husky/_', ['.husky/_', '.husky']],
      ['web/.husky/_', ['web/.husky/_', 'web/.husky']],
      // The root would hold every file; the rest lie outside the repository.
      ['.', []],
      [lane, []],
      ['../elsewhere', []],
      ['/dev/null', []],
    ];
    for (const [value, folders] of cases) {
      expect(hooksFoldersOf(value, lane, commonDir, dir), String(value)).toEqual(folders);
    }
  });

  it('answers a symlinked hooks folder and the folder it points at', () => {
    mkdirSync(join(dir, 'scripts', 'hooks'), { recursive: true });
    symlinkSync(join('scripts', 'hooks'), join(dir, '.githooks'));
    expect(hooksFoldersOf('.githooks', dir, join(dir, '.git'))).toEqual([
      '.githooks',
      'scripts/hooks',
    ]);
  });
});
