import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  BatchDto,
  BatchStartResult,
  EXPORT_LEAVES_OUT,
  ExportResultDto,
  MissingRepoDto,
  OffsiteBackupStatus,
  ProjectDto,
  RestoreOutcome,
  RestoreResultDto,
  TaskDto,
  WorkstreamState,
  WorkstreamSummaryDto,
} from '@10db/contracts';
import { createStore, openDatabase, setAppSetting } from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { RunningDaemon } from '../src/daemon';
import { createEventBus, createStateStore } from '../src/events';
import { createInboxService, createOffsiteBackupCard } from '../src/inbox';
import { FakeAdapter, type FakeScriptBook } from '../src/sessions';
import { apiClient } from './api-client';
import { FakeGh } from './fake-gh';
import {
  createTempClone,
  createTempRepo,
  createTempRepoWithOrigin,
  githubOrigin,
  isolatedGitEnv,
  NETWORK_ENV,
  tempDir,
  waitForAsync,
} from './fixtures';
import { startDaemonWithProfiles } from './daemon-with-profiles';

const commit = (path: string, opId: string) => [
  { do: 'tool' as const, toolName: 'Write', input: { file_path: path, content: `${path}\n` } },
  { do: 'mcp' as const, tool: 'commit', args: { opId, paths: [path], message: `Add ${path}` } },
];

/** Alpha's first session commits and is still running at the export; its second is the new Mac's. */
const BOOK: FakeScriptBook = {
  Done: [[...commit('src/a/done.txt', 'op-export-done'), { do: 'turn_complete' }]],
  Alpha: [
    [...commit('src/a/one.txt', 'op-export-one'), { do: 'await_signal', name: 'never' }],
    [...commit('src/a/two.txt', 'op-export-two'), { do: 'turn_complete' }],
  ],
};

const cleanups: (() => void)[] = [];
const daemons = new Set<RunningDaemon>();
afterEach(async () => {
  for (const daemon of daemons) await daemon.stop();
  daemons.clear();
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

function kept<T extends { cleanup(): void }>(made: T): T {
  cleanups.push(() => {
    made.cleanup();
  });
  return made;
}

/** A link to `path`, as a builder who keeps their repositories behind one has. */
function linkTo(path: string): string {
  const link = join(kept(tempDir('export-link')).path, 'repo');
  symlinkSync(path, link);
  return link;
}

/** A Mac keeps one worktree folder across its restarts, so each data dir has one. */
const worktreeBases = new Map<string, string>();

function worktreeBase(dataDir: string): string {
  const known = worktreeBases.get(dataDir);
  if (known !== undefined) return known;
  const made = kept(tempDir('export-worktrees')).path;
  worktreeBases.set(dataDir, made);
  return made;
}

/** A daemon on `dataDir`, as one Mac runs it: its worktree folder, and a count of restart asks. */
async function mac(
  dataDir: string,
  extra: { gh?: FakeGh; gitConfig?: string; builderHome?: string } = {},
) {
  const restarts: number[] = [];
  const daemon = await startDaemonWithProfiles({
    sandbox: null,
    dataDir,
    builderHome: extra.builderHome ?? kept(tempDir('export-home')).path,
    port: 0,
    adapter: new FakeAdapter(BOOK),
    logLevel: 'warn',
    caffeinate: () => null,
    watch: false,
    worktreeRoot: worktreeBase(dataDir),
    onRestartRequested: () => {
      restarts.push(1);
    },
    ...(extra.gh ? { gh: extra.gh } : {}),
    ...(extra.gitConfig
      ? { networkEnv: () => ({ ...NETWORK_ENV, GIT_CONFIG_GLOBAL: extra.gitConfig ?? '' }) }
      : {}),
  });
  daemons.add(daemon);
  const stop = async () => {
    daemons.delete(daemon);
    await daemon.stop();
  };
  return { daemon, api: apiClient(daemon.url, daemon.token), restarts, stop };
}

type Mac = Awaited<ReturnType<typeof mac>>;

const project = (api: Mac['api'], name: string, repoPath: string, extra = {}) =>
  api.post('/projects', ProjectDto, {
    name,
    repoPath,
    defaultRigor: 'light',
    areas: [{ name: 'a', globs: ['src/a/**'] }],
    ...extra,
  });

/** What the Board shows of a project: its tasks, their columns and what each depends on. */
async function board(api: Mac['api'], projectId: string) {
  const rows = await api.get(`/projects/${projectId}/tasks`, z.array(z.object({ id: z.string() })));
  const tasks = await Promise.all(rows.map((row) => api.get(`/tasks/${row.id}`, TaskDto)));
  return tasks
    .map((t) => ({
      id: t.id,
      title: t.title,
      column: t.boardColumnId,
      dependsOn: t.dependsOn,
      acceptanceCriteria: t.acceptanceCriteria,
    }))
    .sort((a, b) => a.title.localeCompare(b.title));
}

async function exportFrom(api: Mac['api']) {
  const dir = kept(tempDir('export-target')).path;
  const result = await api.post('/settings/export', ExportResultDto, { dir });
  return { ...result, dir };
}

/** Restores `file` and starts 10db again, as the app's supervisor does. */
async function restoreAndRestart(
  target: Mac,
  dataDir: string,
  body: { file: string; replace?: boolean },
  extra: Parameters<typeof mac>[1] = {},
) {
  const { outcome } = await target.api.post('/settings/restore', RestoreResultDto, body);
  expect(outcome).toBe(RestoreOutcome.Restarting);
  await waitForAsync(() => Promise.resolve(target.restarts.length > 0 || undefined));
  await target.stop();
  return mac(dataDir, extra);
}

const git = (dir: string, ...args: string[]) =>
  execFileSync('git', ['-C', dir, ...args], { env: isolatedGitEnv() }).toString();

function read(file: string, sql: string): unknown[] {
  const db = openDatabase(file);
  try {
    return db.$client.prepare(sql).all();
  } finally {
    db.$client.close();
  }
}

/** Writes into `file` what a Mac records once its off-Mac copy to `folder` has failed twice. */
function recordFailingOffsiteCopy(file: string, folder: string) {
  const db = openDatabase(file);
  try {
    const state = createStateStore(createStore(db), createEventBus());
    state.write((ctx) => {
      setAppSetting(ctx, 'backups.offsite_folder', folder);
      setAppSetting(ctx, 'backups.offsite_last', {
        at: '2026-11-01T03:00:00.000Z',
        ok: false,
        message: 'Drive is offline',
        database: null,
      });
      setAppSetting(ctx, 'backups.offsite_failures', 2);
    });
    const inbox = createInboxService({ state, onParkedAnswer: () => undefined });
    createOffsiteBackupCard({ state, inbox }).raise(2, 'Drive is offline');
  } finally {
    db.$client.close();
  }
}

/** The off-Mac copy's settings in `file`, and how many of its cards still ask the builder. */
const offsiteIn = (file: string) => ({
  settings: read(
    file,
    "SELECT key FROM app_settings WHERE key LIKE 'backups.offsite%' ORDER BY key",
  ),
  openCards: read(
    file,
    "SELECT id FROM inbox_items WHERE fold_key = 'offsite-backup-failing' AND state = 'OPEN'",
  ).length,
});

describe('export and restore', () => {
  it('brings the board to a new Mac and waits for the builder to point at the moved repository', async () => {
    const remote = kept(createTempRepoWithOrigin());
    const oldNetwork = kept(githubOrigin(remote.repo.path, remote.origin.path));
    const gh = new FakeGh();
    const sourceDataDir = kept(tempDir('export-source')).path;
    const source = await mac(sourceDataDir, {
      gh,
      gitConfig: oldNetwork.global,
    });
    const shop = await project(source.api, 'shop', remote.repo.path, {
      gateCommand: 'true',
      delivery: 'pull_request',
      workspaceMode: 'worktree',
    });
    const task = (title: string, dependsOn: string[] = []) =>
      source.api.post(`/projects/${shop.id}/tasks`, TaskDto, {
        title,
        acceptanceCriteria: ['it exists'],
        areas: ['a'],
        dependsOn,
      });
    const alpha = await task('Alpha');
    await task('Beta', [alpha.id]);
    const done = await task('Done');
    await source.api.post(`/projects/${shop.id}/batches`, BatchStartResult, {
      title: 'Done',
      taskIds: [done.id],
    });
    await waitForAsync(async () => {
      const batches = await source.api.get(`/projects/${shop.id}/batches`, z.array(BatchDto));
      return batches.some((batch) => batch.title === 'Done' && batch.state === 'SHIPPED')
        ? true
        : undefined;
    }, 45_000);
    await source.api.post(`/projects/${shop.id}/batches`, BatchStartResult, {
      title: 'Alpha',
      taskIds: [alpha.id],
    });
    const cut = await waitForAsync(async () => {
      const batches = await source.api.get(`/projects/${shop.id}/batches`, z.array(BatchDto));
      const batch = batches.find((candidate) => candidate.title === 'Alpha');
      if (!batch?.worktreePath || batch.state !== 'OPEN') return undefined;
      return git(batch.worktreePath, 'log', '--format=%s').includes('Add src/a/one.txt')
        ? batch
        : undefined;
    }, 30_000);
    const before = await board(source.api, shop.id);
    // The runs' history. A running run renews its lease while the export is made and that moves its
    // `updated_at`, so only a finished run's time is compared.
    const history = `SELECT id, state, CASE WHEN state = '${WorkstreamState.Done}' THEN updated_at END AS settledAt FROM workstreams ORDER BY id`;
    const historyBefore = read(join(sourceDataDir, '10db.sqlite'), history);

    const exported = await exportFrom(source.api);
    expect(read(exported.file, history)).toEqual(historyBefore);
    expect(exported.leftOut).toEqual([...EXPORT_LEAVES_OUT]);
    expect(readdirSync(exported.dir)).toEqual([exported.file.slice(exported.dir.length + 1)]);
    // Nothing of this Mac goes along: no record of its git folders, no conversation it keeps.
    expect(
      read(exported.file, "SELECT key FROM app_settings WHERE key LIKE 'checkout_pin.%'"),
    ).toEqual([]);
    expect(
      read(exported.file, 'SELECT id FROM sessions WHERE provider_session_id IS NOT NULL'),
    ).toEqual([]);
    await source.stop();
    // The new Mac: the repository is cloned somewhere else, and the unpushed commit stayed behind.
    rmSync(remote.repo.path, { recursive: true, force: true });
    const clone = kept(createTempClone(remote.origin.path));
    const network = kept(githubOrigin(clone.path, remote.origin.path));
    const dataDir = join(kept(tempDir('export-new-mac')).path, 'data');
    const extra = { gh, gitConfig: network.global };
    const moved = await restoreAndRestart(
      await mac(dataDir, extra),
      dataDir,
      { file: exported.file },
      extra,
    );

    expect(await moved.api.get('/projects', z.array(ProjectDto))).toMatchObject([
      { id: shop.id, name: 'shop', repoPath: shop.repoPath },
    ]);
    expect(await board(moved.api, shop.id)).toEqual(before);
    expect(await moved.api.get('/settings/missing-repos', z.array(MissingRepoDto))).toEqual([
      { projectId: shop.id, name: 'shop', repoPath: shop.repoPath },
    ]);
    const runs = () => moved.api.get('/workstreams?active=false', z.array(WorkstreamSummaryDto));
    const held = await waitForAsync(async () => {
      const run = (await runs()).find((candidate) => candidate.taskTitle === 'Alpha');
      return run?.wait ? run : undefined;
    });
    expect(held.state).toBe(WorkstreamState.Queued);
    expect(held.wait?.line).toContain(shop.repoPath);

    // Pointed at through a link, the project is stored at the repository's real path, and works there.
    const pointed = await moved.api.put(`/projects/${shop.id}/repo-path`, ProjectDto, {
      repoPath: linkTo(clone.path),
    });
    expect(pointed.repoPath).toBe(realpathSync.native(clone.path));
    await waitForAsync(async () => {
      const batches = await moved.api.get(`/projects/${shop.id}/batches`, z.array(BatchDto));
      return batches.some((batch) => batch.title === 'Alpha' && batch.state === 'SHIPPED');
    }, 45_000);
    expect(git(remote.origin.path, 'log', '--format=%s', cut.branch ?? '')).toContain(
      'Add src/a/two.txt',
    );
    expect(await moved.api.get('/settings/missing-repos', z.array(MissingRepoDto))).toEqual([]);
  }, 120_000);

  it('asks before replacing data, keeps a backup of it, refuses a file it cannot read and brings no off-Mac folder', async () => {
    // Both Macs share a home, so the Drive folder has the same path on each.
    const builderHome = kept(tempDir('export-drive-home')).path;
    const drive = join(builderHome, 'Library', 'CloudStorage', 'GoogleDrive-sam', 'My Drive');
    mkdirSync(drive, { recursive: true });
    const chooseDrive = (api: Mac['api']) =>
      api.put('/settings/offsite-backup', OffsiteBackupStatus, { folder: drive });
    const sourceDir = kept(tempDir('export-source')).path;
    const source = await mac(sourceDir, { builderHome });
    const movedRepo = kept(createTempRepo()).path;
    const added = await project(source.api, 'moved', linkTo(movedRepo));
    expect(added.repoPath).toBe(realpathSync.native(movedRepo));
    await chooseDrive(source.api);
    const sourceFile = join(sourceDir, '10db.sqlite');
    recordFailingOffsiteCopy(sourceFile, drive);
    const onSource = offsiteIn(sourceFile);
    expect(onSource.openCards).toBe(1);
    const exported = await exportFrom(source.api);
    await source.stop();
    expect(offsiteIn(exported.file)).toEqual({ settings: [], openCards: 0 });
    expect(offsiteIn(sourceFile)).toEqual(onSource);
    // A file an earlier 10db wrote still carries the folder, so restoring drops it too.
    const older = join(exported.dir, 'older.sqlite');
    copyFileSync(exported.file, older);
    recordFailingOffsiteCopy(older, drive);

    const dataDir = kept(tempDir('export-kept')).path;
    const target = await mac(dataDir, { builderHome });
    await project(target.api, 'kept', kept(createTempRepo()).path);
    await chooseDrive(target.api);

    const newer = join(exported.dir, 'newer.sqlite');
    copyFileSync(exported.file, newer);
    const db = openDatabase(newer);
    db.$client
      .prepare("INSERT INTO __drizzle_migrations (hash, created_at) VALUES ('from-later', 1)")
      .run();
    db.$client.close();
    const notADatabase = join(exported.dir, 'notes.sqlite');
    writeFileSync(notADatabase, 'not a database\n');
    await expect(
      target.api.post('/settings/restore', RestoreResultDto, { file: newer, replace: true }),
    ).rejects.toThrow(/newer version of 10db/);
    await expect(
      target.api.post('/settings/restore', RestoreResultDto, { file: notADatabase, replace: true }),
    ).rejects.toThrow(/not a 10db export/);
    expect(
      await target.api.post('/settings/restore', RestoreResultDto, { file: exported.file }),
    ).toEqual({ outcome: RestoreOutcome.NeedsConfirmation });
    expect(target.restarts).toEqual([]);

    const restored = await restoreAndRestart(
      target,
      dataDir,
      { file: older, replace: true },
      { builderHome },
    );
    expect(await restored.api.get('/projects', z.array(ProjectDto))).toMatchObject([
      { name: 'moved' },
    ]);
    expect(await restored.api.get('/settings/offsite-backup', OffsiteBackupStatus)).toMatchObject({
      folder: null,
      last: null,
    });
    expect(offsiteIn(join(dataDir, '10db.sqlite'))).toEqual({ settings: [], openCards: 0 });
    const backups = join(dataDir, 'backups');
    const [backup, ...others] = readdirSync(backups).filter((name) =>
      /^10db-pre-restore-.*\.sqlite$/.test(name),
    );
    expect(others).toEqual([]);
    expect(read(join(backups, backup ?? ''), 'SELECT name FROM projects')).toEqual([
      { name: 'kept' },
    ]);
    expect(
      read(
        join(backups, backup ?? ''),
        "SELECT value FROM app_settings WHERE key = 'backups.offsite_folder'",
      ),
    ).toEqual([{ value: JSON.stringify(drive) }]);
  }, 60_000);
});
