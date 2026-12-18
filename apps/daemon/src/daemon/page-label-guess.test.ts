import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { AreaRole, type AreaDef, type ProjectDto } from '@10db/contracts';
import {
  createTestStore,
  getAppSetting,
  getProject,
  schema,
  seedProject,
  type Store,
} from '@10db/db';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTempRepo, isolatedGitEnv, type TempDir } from '../../test/fixtures';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { createGit } from '../git';
import {
  guessPendingPageLabels,
  PAGE_LABELS_PENDING_KEY,
  seedPendingPageLabels,
} from './page-label-guess';

let close: () => void;
let store: Store;
let state: StateStore;
let repos: TempDir[];
const warn = vi.fn();

beforeEach(() => {
  const test = createTestStore();
  close = test.close;
  store = test.store;
  state = createStateStore(store, createEventBus());
  repos = [];
  warn.mockReset();
});
afterEach(() => {
  close();
  for (const repo of repos) repo.cleanup();
});

const BOARD: AreaDef = {
  name: 'board',
  globs: ['src/views/board/**'],
  role: AreaRole.Page,
  route: '/board',
};

const FILES = {
  'package.json': '{}',
  'src/App.tsx': [
    "import { Routes, Route } from 'react-router-dom';",
    "import Board from './views/board/Board';",
    "const nav = [{ to: '/board', label: 'Task Board' }];",
    'export const App = () => (',
    '  <Routes>',
    '    <Route path="/board" element={<Board />} />',
    '  </Routes>',
    ');',
  ].join('\n'),
  'src/views/board/Board.tsx': 'export default function Board() { return null; }\n',
};

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, env: isolatedGitEnv(), stdio: 'pipe' });

/** A repository whose app names a Board page, labelled "Task Board" by its nav. */
function appRepo(): string {
  const repo = createTempRepo();
  repos.push(repo);
  for (const [file, text] of Object.entries(FILES)) {
    mkdirSync(dirname(join(repo.path, file)), { recursive: true });
    writeFileSync(join(repo.path, file), text);
  }
  git(repo.path, 'add', ...Object.keys(FILES));
  git(repo.path, 'commit', '-q', '-m', 'app');
  return repo.path;
}

const pending = () => getAppSetting(state.db, PAGE_LABELS_PENDING_KEY);
const labelOf = (project: ProjectDto) =>
  getProject(state.db, project.id).areas.find((a) => a.name === 'board')?.label;
const deps = () => ({ state, git: createGit(), logger: { warn } });

describe('guessing page labels at start', () => {
  it('labels a page from the nav and takes the project off the list', async () => {
    const project = seedProject(store, { repoPath: appRepo(), areas: [BOARD] });
    seedPendingPageLabels(state);

    await guessPendingPageLabels(deps());

    expect(labelOf(project)).toBe('Task Board');
    expect(pending()).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  });

  it('reads nothing of a project with no unlabelled page', async () => {
    // Its repository does not exist: a read of it would be logged and leave the project listed.
    seedProject(store, { repoPath: '/nonexistent/10db-no-such-repo' });
    seedPendingPageLabels(state);

    await guessPendingPageLabels(deps());

    expect(pending()).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  });

  it('takes a project its patch refuses off the list after one try, and goes on to the next', async () => {
    const refused = seedProject(store, {
      name: 'refused',
      repoPath: appRepo(),
      areas: [BOARD],
    });
    // A row an invariant the schema now checks refuses: a pre-check with no gate to run it.
    state.write((ctx) => {
      ctx.tx
        .update(schema.projects)
        .set({ gateCommand: null, precheckCommand: 'true' })
        .where(eq(schema.projects.id, refused.id))
        .run();
    });
    const fine = seedProject(store, { name: 'fine', repoPath: appRepo(), areas: [BOARD] });
    seedPendingPageLabels(state);

    await guessPendingPageLabels(deps());

    expect(labelOf(fine)).toBe('Task Board');
    expect(labelOf(refused)).toBeUndefined();
    expect(pending()).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[1]).toBe('page labels not saved');
  });

  it('keeps a project whose page files could not be read, to be guessed at a later start', async () => {
    const path = appRepo();
    const project = seedProject(store, { repoPath: path, areas: [BOARD] });
    seedPendingPageLabels(state);
    // A partial clone's missing blobs are never fetched, so its page files are not read.
    git(path, 'config', 'remote.origin.promisor', 'true');

    await guessPendingPageLabels(deps());

    expect(labelOf(project)).toBeUndefined();
    expect(pending()).toEqual([project.id]);
    expect(warn).toHaveBeenCalledTimes(1);

    git(path, 'config', '--unset', 'remote.origin.promisor');
    await guessPendingPageLabels(deps());

    expect(labelOf(project)).toBe('Task Board');
    expect(pending()).toEqual([]);
  });

  it('leaves the project listed and logs nothing when the start is aborted mid-read', async () => {
    const project = seedProject(store, { repoPath: appRepo(), areas: [BOARD] });
    seedPendingPageLabels(state);
    const abort = new AbortController();
    const real = createGit();

    await expect(
      guessPendingPageLabels(
        {
          state,
          logger: { warn },
          git: {
            survey: (path, commits, signal, revision) => {
              abort.abort();
              return real.survey(path, commits, signal, revision);
            },
            surveyTexts: (path, paths, options) => real.surveyTexts(path, paths, options),
          },
        },
        abort.signal,
      ),
    ).rejects.toThrow();

    expect(pending()).toEqual([project.id]);
    expect(warn).not.toHaveBeenCalled();
  });
});
