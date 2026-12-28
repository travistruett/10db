import { mkdirSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { tempDir } from '../../test/fixtures';
import { trackedEnvFiles } from './tracked-env-files';

describe('the env files a copy may read', () => {
  it('keeps plain tracked files and drops a parent swapped for a link and a path under node_modules', () => {
    const dir = tempDir('tracked-env').path;
    for (const d of ['a', 'b', 'node_modules/x']) mkdirSync(join(dir, d), { recursive: true });
    writeFileSync(join(dir, '.env'), 'A=1\n');
    writeFileSync(join(dir, 'a', '.env'), 'PUBLIC=1\n');
    writeFileSync(join(dir, 'b', '.env'), 'SECRET=1\n');
    writeFileSync(join(dir, 'node_modules', 'x', '.env'), 'N=1\n');
    const tracked = ['.env', 'a/.env', 'node_modules/x/.env', 'README.md', 'gone/.env'];

    expect(trackedEnvFiles(tracked, dir)).toEqual(['.env', 'a/.env']);

    renameSync(join(dir, 'a'), join(dir, 'a.old'));
    symlinkSync(join(dir, 'b'), join(dir, 'a'));
    expect(trackedEnvFiles(tracked, dir)).toEqual(['.env']);
  });
});
