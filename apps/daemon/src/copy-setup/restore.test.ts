import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { getPass } from '@10db/db';
import { afterEach, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { waitFor } from '../../test/fixtures';
import { createPassCopyRuns, openPass, type PassCopyDeps } from '../delivery';
import { restoreCopyToStart, seededByTheCut } from './restore';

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
  h.teammatePush('main', 'package-lock.json', '{}\n');
  const task = h.addTask('Settings: work', { areas: ['settings'] });
  const copyDeps: PassCopyDeps = {
    apps: {
      ensure: () => Promise.resolve({ up: true, appUrl: null }),
      restart: () => Promise.resolve(),
      stop: () => Promise.resolve(),
      address: () => null,
      verify: () => Promise.resolve(null),
      copyLog: () => Promise.resolve(''),
      useDraft: () => undefined,
    },
    setup: { abandon: () => Promise.resolve() },
    onboarding: {
      get: () => null,
      start: () => {
        throw new Error('not worked out here');
      },
      retry: () => {
        throw new Error('not worked out here');
      },
      isWorkedOut: () => true,
      passDraft: () => null,
    },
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
  const inCopy = (...args: string[]): string => h.git$('-C', copy, ...args);
  // What the cut made: a seeded package. It is read before the session works, as the setup does.
  mark('node_modules/pkg/index.js', 'seeded\n');
  // Worked out from Your folder and the start commit, never from the copy the session writes in.
  const seeded = await seededByTheCut(h.git, {
    main: h.repo,
    startSha: pass.startSha,
    seedNames: ['node_modules'],
  });
  // What a setup session leaves: a tracked edit, new files (one ignored), a node_modules of its own, and a
  // commit on another branch it switched the copy to.
  mark('src/notes.md', 'edited by the session\n');
  mark('compose.override.yml', 'services: {}\n');
  mark('dist/out.js', 'built\n');
  mark('sub/node_modules/evil.js', 'planted\n');
  const branch = inCopy('symbolic-ref', '--short', 'HEAD');
  inCopy('switch', '-q', '-c', 'session-work');
  mark('session-work.txt', 'on another branch\n');
  inCopy('add', 'session-work.txt');
  inCopy('-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-q', '-m', 'work');
  const otherTip = inCopy('rev-parse', 'session-work');
  const before = folderState();

  await restoreCopyToStart(h.git, { copy, branch, start: pass.startSha, seeded });

  expect(readFileSync(join(copy, 'src/notes.md'), 'utf8')).toBe('notes\n');
  expect(existsSync(join(copy, 'compose.override.yml'))).toBe(false);
  expect(existsSync(join(copy, 'dist/out.js'))).toBe(false);
  expect(existsSync(join(copy, 'sub/node_modules/evil.js'))).toBe(false);
  expect(existsSync(join(copy, 'node_modules/pkg/index.js'))).toBe(true);
  expect(await h.git.changedPaths(copy)).toEqual([]);
  // The copy is on the pass's branch at its start again, and the branch the session made was not moved.
  expect(inCopy('symbolic-ref', '--short', 'HEAD')).toBe(branch);
  expect(inCopy('rev-parse', 'HEAD')).toBe(pass.startSha);
  expect(inCopy('rev-parse', 'session-work')).toBe(otherTip);
  expect(folderState()).toBe(before);

  // A session that made the pass's branch a symbolic ref to another branch gets nothing moved.
  inCopy('symbolic-ref', `refs/heads/${branch}`, 'refs/heads/session-work');
  await expect(
    restoreCopyToStart(h.git, { copy, branch, start: pass.startSha, seeded }),
  ).rejects.toThrow('symbolic ref');
  expect(inCopy('rev-parse', 'session-work')).toBe(otherTip);
});
