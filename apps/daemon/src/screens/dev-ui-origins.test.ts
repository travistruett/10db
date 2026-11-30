import {
  AppUrl,
  CopyId,
  mintId,
  PassCopyState,
  type PassId,
  type ProjectDto,
} from '@10db/contracts';
import {
  closePass,
  createTestStore,
  insertPass,
  patchProject,
  patchPassCopy,
  seedProject,
  setClosePlan,
  type Store,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { devUiOrigins } from './dev-ui-origins';

// The dev UI token reaches a browser origin only while it is 10db's own UI: the configured one, and a
// pass copy's app of the project that serves it, for as long as that pass is live.

const CONFIGURED = 'http://localhost:1420';

let store: Store;
let close: () => void;

beforeEach(() => {
  ({ store, close } = createTestStore());
});
afterEach(() => {
  close();
});

function withAppUrl(project: ProjectDto, appUrl: string): ProjectDto {
  return store.write((ctx) => patchProject(ctx, project.id, { appUrl: AppUrl.parse(appUrl) }))
    .value;
}

function livePass(project: ProjectDto, appUrl: string): PassId {
  return store.write((ctx) => {
    const { pass } = insertPass(ctx, {
      id: mintId('Pass'),
      projectId: project.id,
      name: 'Polish',
      pageCap: 4,
      returnBranch: 'main',
      startSha: 'a'.repeat(40),
      copyId: CopyId.parse(project.id.slice(-12).replace(/[^0-9a-f]/g, '0')),
      copyState: PassCopyState.Making,
      teardownCommand: null,
      teardownSha: null,
      branch: `10db/polish-${project.id.slice(-6)}`,
      baseBranch: 'main',
      repo: null,
      taskIds: [],
      dirt: [],
    });
    patchPassCopy(ctx, pass.id, {
      state: PassCopyState.Ready,
      appUrl: AppUrl.parse(new URL(appUrl).origin),
    });
    return pass.id;
  }).value;
}

describe('the origins that are 10db’s own dev UI', () => {
  it('admits a live pass copy of 10db’s own project, and not a closed pass or another project’s copy', () => {
    const own = withAppUrl(seedProject(store), CONFIGURED);
    const other = withAppUrl(seedProject(store), 'http://localhost:3000');
    expect([...devUiOrigins(store.db, CONFIGURED)]).toEqual([CONFIGURED]);
    expect(devUiOrigins(store.db, null).size).toBe(0);

    const passId = livePass(own, 'http://127.0.0.1:51001');
    livePass(other, 'http://127.0.0.1:51002');
    expect([...devUiOrigins(store.db, CONFIGURED)].sort()).toEqual([
      'http://127.0.0.1:51001',
      CONFIGURED,
    ]);

    store.write((ctx) => {
      setClosePlan(ctx, passId, { token: 't', pages: [], files: [], shared: [] });
      closePass(ctx, passId, { settled: true });
    });
    expect([...devUiOrigins(store.db, CONFIGURED)]).toEqual([CONFIGURED]);
  });
});
