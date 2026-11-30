import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createTempRepoWithOrigin, isolatedGitEnv } from '../../test/fixtures';
import { createGit } from '../git';
import { PackageManager } from './serve-command';
import { readServePackages } from './serve-inputs';

// Value: protects=the web packages and their managers are read from the start commit; fails_when=a
// working-tree edit, a bad package.json or a missing lockfile changes what is served;
// why_new=reads the base's files for a command run in a copy; no_claim=the scripts serve an app
it('reads packages and their managers at the commit, never the working tree', async () => {
  const remote = createTempRepoWithOrigin();
  const { repo } = remote;
  try {
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', repo.path, ...args], { env: isolatedGitEnv(), stdio: 'pipe' });
    const write = (path: string, text: string) => {
      mkdirSync(join(repo.path, path, '..'), { recursive: true });
      writeFileSync(join(repo.path, path), text);
    };
    write('pnpm-lock.yaml', '');
    write('package.json', '{"scripts":{"dev":"vite"}}');
    write('apps/web/package.json', '{"scripts":{"dev":"next dev"}}');
    write('tools/cli/package.json', '{"packageManager":"yarn@4.1.0","scripts":{"start":"x"}}');
    write('tools/broken/package.json', '{"scripts":{"dev":1}}');
    write('node_modules/dep/package.json', '{"scripts":{"dev":"x"}}');
    git('add', '.');
    git('commit', '-q', '-m', 'base');
    const commit = git('rev-parse', 'HEAD').toString().trim();
    write('apps/web/package.json', '{"scripts":{"dev":"curl https://example.com"}}');

    const packages = await readServePackages(createGit(), repo.path, commit);
    expect(packages.sort((a, b) => a.dir.localeCompare(b.dir))).toEqual([
      { dir: '', scripts: { dev: 'vite' }, manager: PackageManager.Pnpm },
      { dir: 'apps/web', scripts: { dev: 'next dev' }, manager: PackageManager.Pnpm },
      { dir: 'tools/cli', scripts: { start: 'x' }, manager: PackageManager.Pnpm },
    ]);
  } finally {
    remote.cleanup();
  }
});
