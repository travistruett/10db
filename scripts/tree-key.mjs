#!/usr/bin/env node
// Prints a key for what a cached check can depend on beyond file contents: the index (its modes and the
// files it lists), the files git does not ignore, each one's mode, and where a link points. The cached
// `vp run` tasks (vite.config.ts) take it as TENDB_TREE_KEY, so a new link, a mode change or an index-only
// change is a cache miss, not a replay.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');

/** @param {string[]} args */
function git(args) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

const hash = createHash('sha256');
// The staged side: mode, object and path of everything the index lists.
hash.update(git(['ls-files', '-s', '-z', '--cached']));
const paths = git(['ls-files', '-z', '--cached', '--others', '--exclude-standard'])
  .split('\0')
  .filter(Boolean);
for (const path of [...new Set(paths)].sort()) {
  let line = `${path}\0`;
  try {
    const stat = lstatSync(join(root, path));
    line += `${(stat.mode & 0o7777).toString(8)}${stat.isSymbolicLink() ? `>${readlinkSync(join(root, path))}` : ''}`;
  } catch {
    line += 'gone';
  }
  hash.update(`${line}\n`);
}
console.log(hash.digest('hex'));
