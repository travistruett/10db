/**
 * Times a chat start's walk for secret files (`openReadsFor`) over a made-up tree of 130,000 folders in five
 * projects, and counts the folders each walk lists: with nothing remembered, within the memory's limit, after
 * a `.env` is added, and past the limit. The tree is made in a temp folder and removed at the end. Manual, as
 * making it takes minutes; never part of the gate.
 *
 *   pnpm --filter @10db/daemon measure:open-reads
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  createDirectoryListings,
  openReadsFor,
  OpenReadsScope,
  type ListDirectory,
} from '../src/sandbox';

class ScanError extends Error {
  override readonly name = 'ScanError';
}

/** How many folders each project holds, its root included. */
const PROJECT_FOLDERS = [110_000, 5_000, 5_000, 5_000, 5_000];
const TOTAL = PROJECT_FOLDERS.reduce((sum, count) => sum + count, 0);
/** Half the tree, so half of it can't be remembered. */
const SMALL_LIMIT = TOTAL / 2;
/** Each folder holds this many others, until the project has its count. */
const CHILDREN = 8;
/** Longer than a folder must have been still for its listing to be kept. */
const SETTLE_MS = 2_500;
const RUNS = 3;
const PAST_LIMIT_RUNS = 6;

/** Makes a project of `count` nested folders with one small file in each, and returns them, root first. */
function makeProject(root: string, count: number): string[] {
  const folders = [root];
  mkdirSync(root);
  for (let parent = 0; folders.length < count; parent += 1) {
    const under = folders[parent];
    if (under === undefined) throw new ScanError(`ran out of folders under ${root}`);
    for (let child = 0; child < CHILDREN && folders.length < count; child += 1) {
      const folder = join(under, `d${String(child)}`);
      mkdirSync(folder);
      folders.push(folder);
    }
  }
  for (const folder of folders) writeFileSync(join(folder, 'file.txt'), 'x');
  return folders;
}

const base = realpathSync(mkdtempSync(join(tmpdir(), 'open-reads-scan-')));
try {
  const home = join(base, 'home');
  mkdirSync(home);
  const projects = PROJECT_FOLDERS.map((_, index) => join(base, `project-${String(index)}`));
  const folders = projects.flatMap((root, index) => makeProject(root, PROJECT_FOLDERS[index] ?? 0));
  const checkout = projects[0];
  const changed = folders[TOTAL / 2];
  if (checkout === undefined || changed === undefined) throw new ScanError('the tree is empty');
  console.log(`${String(folders.length)} folders in ${String(projects.length)} projects`);
  await delay(SETTLE_MS);

  let listed = 0;
  const counting: ListDirectory = async (dir) => {
    listed += 1;
    return readdir(dir, { withFileTypes: true });
  };
  const scan = async (label: string, list: ListDirectory): Promise<readonly string[]> => {
    listed = 0;
    const from = performance.now();
    const found = await openReadsFor({
      checkout,
      projects,
      home,
      scope: OpenReadsScope.Machine,
      needed: [home, ...projects],
      list,
    });
    const seconds = ((performance.now() - from) / 1000).toFixed(2);
    if (found.kind !== 'open') throw new ScanError(`closed: ${found.why}`);
    console.log(`${label}: ${seconds} s, ${String(listed)} folders listed`);
    return found.reads.secretFiles;
  };

  for (let run = 1; run <= RUNS; run += 1)
    await scan(`nothing remembered, scan ${String(run)}`, counting);

  globalThis.gc?.();
  const before = process.memoryUsage().heapUsed;
  const remembering = createDirectoryListings({ list: counting });
  for (let run = 1; run <= RUNS; run += 1)
    await scan(`default limit, scan ${String(run)}`, remembering);
  globalThis.gc?.();
  const grown = (process.memoryUsage().heapUsed - before) / 1024 / 1024;
  const precision = globalThis.gc === undefined ? ' (approximate: run node with --expose-gc)' : '';
  console.log(`heap growth of the default-limit memory: ${grown.toFixed(0)} MB${precision}`);

  const env = join(changed, '.env');
  writeFileSync(env, 'TOKEN=x');
  const secrets = await scan('default limit, after adding a .env', remembering);
  console.log(`the added .env is denied: ${String(secrets.includes(env))}`);

  // Taken in turns with a walk that remembers nothing, so a change in the Mac's load reaches both.
  const past = createDirectoryListings({ list: counting, limit: SMALL_LIMIT });
  for (let run = 1; run <= PAST_LIMIT_RUNS; run += 1) {
    await scan(`limit ${String(SMALL_LIMIT)}, scan ${String(run)}`, past);
    await scan(`nothing remembered, beside scan ${String(run)}`, counting);
  }
} finally {
  rmSync(base, { recursive: true, force: true });
}
