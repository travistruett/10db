import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createTempRepo, isolatedGitEnv, tempDir, type TempDir } from '../../test/fixtures';
import { placeAttachments } from './materialize';

let repo: TempDir;
let store: TempDir;
beforeEach(() => {
  repo = createTempRepo();
  store = tempDir('attachments');
});
afterEach(() => {
  repo.cleanup();
  store.cleanup();
});

const git = (...args: string[]) =>
  execFileSync('git', ['-C', repo.path, ...args], {
    env: isolatedGitEnv(),
    stdio: ['ignore', 'pipe', 'pipe'],
  }).toString();

const kept = (name: string, text: string) => {
  const sha256 = createHash('sha256').update(text).digest('hex');
  const storedPath = join(store.path, `${sha256}.txt`);
  mkdirSync(store.path, { recursive: true });
  writeFileSync(storedPath, text, { mode: 0o600 });
  return { name, size: Buffer.byteLength(text), sha256, storedPath, description: text };
};

it('places each file read-only where git never sees it, and a second placing changes nothing', async () => {
  const rows = [kept('spec.md', '# The spec\n'), kept('notes.txt', 'notes\n')];

  const placed = await placeAttachments(repo.path, rows);

  const dir = join(repo.path, '.10db', 'attachments');
  expect(placed.map((p) => p.name)).toEqual(['spec.md', 'notes.txt']);
  expect(readFileSync(join(dir, 'spec.md'), 'utf8')).toBe('# The spec\n');
  expect(statSync(join(dir, 'spec.md')).mode & 0o777).toBe(0o444);
  expect(git('status', '--porcelain', '--untracked-files=all')).toBe('');
  git('add', '-A');
  expect(git('diff', '--cached', '--name-only')).toBe('');

  const before = readdirSync(dir).sort();
  const again = await placeAttachments(repo.path, rows);
  expect(again.map((p) => p.name)).toEqual(['spec.md', 'notes.txt']);
  expect(readdirSync(dir).sort()).toEqual(before);
});

it('places a different file under a free name beside one of the same name, deleting nothing', async () => {
  await placeAttachments(repo.path, [kept('spec.md', 'one\n')]);

  const placed = await placeAttachments(repo.path, [kept('spec.md', 'two\n')]);

  const dir = join(repo.path, '.10db', 'attachments');
  expect(placed.map((p) => p.name)).toEqual(['spec-2.md']);
  expect(readFileSync(join(dir, 'spec.md'), 'utf8')).toBe('one\n');
  expect(readFileSync(join(dir, 'spec-2.md'), 'utf8')).toBe('two\n');
});
