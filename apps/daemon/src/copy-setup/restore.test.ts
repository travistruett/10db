import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { getPass } from '@10db/db';
import { afterEach, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { waitFor } from '../../test/fixtures';
import { createPassCopyRuns, openPass, type PassCopyDeps } from '../delivery';
import { restoreCopyToStart } from './restore';

let h: DeliveryHarness;
afterEach(() => {
  h.close();
});

/** Everything of Your folder a restore of the pass's copy could disturb. */
function folderState(): string {
  return [
    h.git$('symbolic-ref', 'HEAD'),
    h.git$('rev-parse', 'HEAD'),
    h.git$('ls-files', '-s'),
    h.git$('status', '--porcelain=v2', '-uall', '--ignored'),
    readFileSync(join(h.repo, 'README.md'), 'utf8'),
  ].join('\n--\n');
}

it("puts the pass's copy back to its start, keeps its seeded packages and leaves Your folder alone", async () => {
  h = createDeliveryHarness({
    areas: [
      { name: 'settings', globs: ['src/settings/**'], role: 'page', route: '/settings' },
      { name: 'src', globs: ['src/**'], role: 'shared' },
    ],
  });
  // The copy is cut at origin's base, so the files it holds come from a push.
  h.teammatePush('main', '.gitignore', 'dist/\nnode_modules/\n');
  h.teammatePush('main', 'src/notes.md', 'notes\n');
  const task = h.addTask('Settings: work', { areas: ['settings'] });
  const copyDeps: PassCopyDeps = {
    apps: {
      ensure: () => Promise.resolve({ up: true, appUrl: null }),
      restart: () => Promise.resolve(),
      stop: () => Promise.resolve(),
      address: () => null,
    },
    setup: { run: () => Promise.resolve({ kind: 'stopped' }) },
  };
  const opened = await openPass(
    h.ctx,
    { projectId: h.project.id, name: 'Notes pass', taskIds: [task.id] },
    {
      leaseMs: 60_000,
      putBack: () => Promise.resolve({ applied: [], left: [] }),
      copies: createPassCopyRuns(h.ctx, copyDeps),
    },
  );
  await waitFor(() => getPass(h.store.db, opened.pass.id).copy.state === 'ready');
  const pass = getPass(h.store.db, opened.pass.id);
  const copy = pass.copy.folder ?? '';
  const mark = (path: string, text: string): void => {
    mkdirSync(join(copy, path, '..'), { recursive: true });
    writeFileSync(join(copy, path), text);
  };
  // What a setup session leaves: a tracked edit, new files (one ignored), and a package that was seeded.
  mark('src/notes.md', 'edited by the session\n');
  mark('compose.override.yml', 'services: {}\n');
  mark('dist/out.js', 'built\n');
  mark('node_modules/pkg/index.js', 'seeded\n');
  const before = folderState();

  await restoreCopyToStart(h.git, {
    main: h.repo,
    copy,
    start: pass.startSha,
    seed: ['node_modules'],
  });

  expect(readFileSync(join(copy, 'src/notes.md'), 'utf8')).toBe('notes\n');
  expect(existsSync(join(copy, 'compose.override.yml'))).toBe(false);
  expect(existsSync(join(copy, 'dist/out.js'))).toBe(false);
  expect(existsSync(join(copy, 'node_modules/pkg/index.js'))).toBe(true);
  expect(await h.git.changedPaths(copy)).toEqual([]);
  expect(folderState()).toBe(before);
});
