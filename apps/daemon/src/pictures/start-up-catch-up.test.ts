import { readAppPreviewHealth } from '../app-preview-health';
import { AppUrl, PictureFormat } from '@10db/contracts';
import {
  getPictureVerdict,
  insertTaskScreen,
  patchProject,
  setTaskStatus,
  insertBatch,
  insertLocalCopy,
  insertTaskPageReports,
  insertWorkstream,
  listPairedScreenRows,
  listPictureComposites,
  listTaskPageReports,
  setTaskPageStory,
} from '@10db/db';
import { afterEach, expect, it } from 'vitest';
import { copyAppRuntime } from '../../test/copy-app-runtime';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { FakeCamera } from '../../test/fake-camera';
import { waitFor } from '../../test/fixtures';
import { noisePng, pngImage } from '../../test/png';
import { ManualClock } from '../clock';
import { silentLogger } from '../log';
import { createGateRunner } from '../verify';
import { createSignInReporter, startPictures, writePicture, type Pictures } from './index';
import type { PicturesDeps } from './pictures';

let h: DeliveryHarness;
afterEach(() => {
  h.close();
});

/** The service on the harness, its start-up catch-up included. */
function start(
  camera: FakeCamera,
  changedFiles?: PicturesDeps['changedFiles'],
  clock = new ManualClock(),
): Pictures {
  return startPictures({
    state: h.ctx.state,
    bus: h.bus,
    camera,
    appRuntime: copyAppRuntime(h, () => Promise.reject(new Error('no sign-in here'))),
    daemonPort: Promise.resolve(8800),
    prepareBrowser: () => undefined,
    git: h.git,
    signIn: {
      gate: createGateRunner({ sandbox: null, logger: silentLogger }),
      dataDir: h.dataDir,
      now: () => Date.now(),
      sessionEnv: () => ({}),
      rules: () => [],
      checkouts: () => [],
      answers: () => Promise.resolve(true),
      stacks: {
        containersOf: () => Promise.resolve({ containers: [], engineDown: false }),
        stackOnPort: () => Promise.resolve([]),
      },
      copyName: () => null,
      statusAt: () => Promise.resolve(200),
    },
    signInReporter: createSignInReporter({ state: h.ctx.state }),
    appPreviewHealth: (projectId) => readAppPreviewHealth(h.ctx.state.db, projectId),
    dataDir: h.dataDir,
    clock,
    logger: silentLogger,
    devUi: null,
    picturesNeed: () => null,
    ...(changedFiles === undefined ? {} : { changedFiles }),
  });
}

function finishedCopy() {
  h = createDeliveryHarness({});
  const task = h.addTask('People list', { areas: ['api', 'ui'] });
  const run = h.state.write((w) => {
    patchProject(w, h.project.id, {
      appUrl: AppUrl.parse('http://127.0.0.1:8801'),
      areas: [
        { name: 'api', role: 'page', route: '/people', globs: ['src/api/**'] },
        { name: 'ui', role: 'page', route: '/settings', globs: ['src/ui/**'] },
      ],
      copiesRunApp: true,
      appStartCommand: 'echo "$TENDB_APP_URL"',
    });
    const batch = insertBatch(w, {
      projectId: h.project.id,
      title: 'copy',
      baseBranch: 'main',
      worktreePath: h.repo,
    });
    insertLocalCopy(w, { batchId: batch.id, teardownCommand: 'true' });
    return insertWorkstream(w, task.id, {
      batchId: batch.id,
      first: { model: 'claude-sonnet-5-5', effort: 'medium' },
    });
  });
  h.settle(run.id, 'DONE');
  return { task, run };
}

it('only keeps the newer run when the same copy reopens during a capture', async () => {
  const { task, run } = finishedCopy();
  const camera = new FakeCamera();
  const shoot = camera.shoot.bind(camera);
  camera.shoot = async (input) => {
    const shot = await shoot(input);
    if (camera.shots.length === 1) {
      const newer = h.state.write((w) => {
        setTaskStatus(w, task.id, 'open');
        return insertWorkstream(w, task.id, {
          batchId: run.batchId,
          first: { model: 'claude-sonnet-5-5', effort: 'medium' },
        });
      });
      h.settle(newer.id, 'DONE');
    }
    return shot;
  };
  const pictures = start(camera);
  try {
    await waitFor(() => getPictureVerdict(h.state.db, task.id) ?? undefined);
    expect(camera.shots.filter((shot) => shot.route === '/people')).toHaveLength(2);
    expect(listPairedScreenRows(h.state.db, task.id).map((row) => row.route)).toEqual([
      '/people',
      '/settings',
    ]);
  } finally {
    await pictures.stop();
  }
});

it('retries a local copy when an early route is loading and a later one is ready', async () => {
  const { task } = finishedCopy();
  const clock = new ManualClock();
  const camera = new FakeCamera();
  const shoot = camera.shoot.bind(camera);
  camera.shoot = async (input) => {
    const shot = await shoot(input);
    return input.route === '/people' && camera.shots.length <= 4
      ? { ...shot, settled: false, settleReason: 'loading text' }
      : shot;
  };
  const pictures = start(camera, undefined, clock);
  try {
    const verdict = () => getPictureVerdict(h.state.db, task.id);
    const initial = await waitFor(() => verdict() ?? undefined);
    expect(initial.routes[0]?.verdict).toBe('unsettled');
    expect(camera.shots).toHaveLength(4);
    clock.advance(60_000);
    await waitFor(() => verdict()?.afterId !== initial.afterId || undefined);
    expect(verdict()?.routes[0]?.verdict).toBe('after_only');
    expect(listPairedScreenRows(h.state.db, task.id)).toHaveLength(6);
  } finally {
    await pictures.stop();
  }
});

// Value: protects=a page that failed to load once beside another that did is asked for again;
// fails_when=one failed load is final, so the route goes out of the post with no word;
// why_new=escaped bug: a page answering an error once lost its picture; no_claim=which failures the browser reports.
it('asks again for the one route whose page failed to load', async () => {
  const { task } = finishedCopy();
  const camera = new FakeCamera();
  camera.outcomes = ['failed'];
  const pictures = start(camera);
  try {
    const verdict = await waitFor(() => getPictureVerdict(h.state.db, task.id) ?? undefined);
    expect(verdict.routes.map((r) => r.route).sort()).toEqual(['/people', '/settings']);
  } finally {
    await pictures.stop();
  }
});

// Value: protects=a verified replay outlives a later try that cannot play it, on the same code only;
// fails_when=a retry's failed replay replaces the kept GIF, or a GIF of older code stands for newer code;
// why_new=escaped bug: the retry of one slow page deleted another page's verified replay; no_claim=what the GIF shows.
it.each([
  { what: 'keeps a verified replay a later try of the same code cannot play', moves: false },
  { what: 'drops a verified replay that newer code cannot play', moves: true },
])('$what', async ({ moves }) => {
  const { task, run } = finishedCopy();
  h.state.write((w) => {
    insertTaskPageReports(w, {
      taskId: task.id,
      workstreamId: run.id,
      turnId: null,
      routes: ['/people'],
    });
    const [report] = listTaskPageReports(w.tx, { taskId: task.id, workstreamId: run.id });
    if (report === undefined) throw new Error('no report');
    setTaskPageStory(w, {
      reportId: report.id,
      steps: [{ action: 'click', target: { role: 'link', name: 'Ada' }, caption: 'Open Ada' }],
    });
  });
  const clock = new ManualClock();
  const camera = new FakeCamera();
  const shoot = camera.shoot.bind(camera);
  let slow = true;
  camera.shoot = async (input) => {
    const shot = await shoot(input);
    return slow && input.route === '/settings'
      ? { ...shot, settled: false, settleReason: 'loading text' }
      : shot;
  };
  const pictures = start(camera, undefined, clock);
  try {
    const gif = () =>
      listPictureComposites(h.state.db, task.id).find((c) => c.format === PictureFormat.Gif);
    const first = await waitFor(gif);
    const initial = await waitFor(() => getPictureVerdict(h.state.db, task.id) ?? undefined);
    slow = false;
    camera.story = () => {
      throw new Error('the browser went away');
    };
    if (moves) h.commit('src/ui/another-task.ts');
    clock.advance(60_000);
    const later = await waitFor(() => {
      const verdict = getPictureVerdict(h.state.db, task.id);
      return verdict === null || verdict.afterId === initial.afterId ? undefined : verdict;
    });
    expect(gif()?.sha256).toBe(moves ? undefined : first.sha256);
    expect(later.routes.find((r) => r.route === '/people')?.steps?.shown).toBe(!moves);
  } finally {
    await pictures.stop();
  }
});

// Value: protects=start-up's catch-up composes a pending verdict and keeps it instead of crashing the
// daemon; fails_when=the catch-up reads state the service declares after it runs;
// why_new=escaped bug: a restart with a pending changed page crashed the daemon on every start;
// no_claim=the composite looks right.
it('keeps the pending verdict of a done task with a changed page when the service starts', async () => {
  h = createDeliveryHarness({});
  h.state.write((w) =>
    patchProject(w, h.project.id, { appUrl: AppUrl.parse('http://127.0.0.1:8801') }),
  );
  const task = h.addTask('Billing page', { areas: ['api'] });
  const stored = (kind: 'before' | 'after', bytes: Uint8Array): void => {
    const file = writePicture(h.dataDir, bytes);
    h.state.write((w) =>
      insertTaskScreen(w, {
        taskId: task.id,
        turnId: null,
        kind,
        route: '/people',
        viewport: { width: 1440, height: 900 },
        theme: 'default',
        sha256: file.sha256,
        size: bytes.length,
        width: 1440,
        height: 900,
        storedPath: file.storedPath,
        keptSha: null,
        settled: true,
        pageTime: '2000-01-01T00:00:00.000Z',
      }),
    );
  };
  stored('before', pngImage(64, 64));
  stored('after', noisePng(64, 64));
  h.state.write((w) => {
    setTaskStatus(w, task.id, 'done');
  });

  const pictures = start(new FakeCamera());
  const verdict = await waitFor(() => getPictureVerdict(h.store.db, task.id) ?? undefined);
  await pictures.stop();

  expect(verdict.routes.map((r) => [r.route, r.verdict])).toEqual([['/people', 'changed']]);
});

// Value: protects=a done task that names no page is asked for its after, and the capture follows its
// changed files to the page they fall in; fails_when=an after is asked only of a task naming a page, or
// the capture is not handed the changed files; why_new=escaped bug: tasks that edited a page's files but
// named none got no after; no_claim=the route rule itself (picture-routes.test.ts) or a copy's app.
it('takes the after of a done task that names no page, of the page its change fell in', async () => {
  h = createDeliveryHarness({});
  h.state.write((w) =>
    patchProject(w, h.project.id, {
      appUrl: AppUrl.parse('http://127.0.0.1:8801'),
      areas: [
        { name: 'api', globs: ['src/api/**'] },
        { name: 'people', role: 'page', route: '/people', globs: ['src/people/**'] },
      ],
    }),
  );
  const task = h.addTask('People list', { areas: ['api'], workspaceMode: 'shared' });
  h.state.write((w) => {
    setTaskStatus(w, task.id, 'done');
  });
  const camera = new FakeCamera();
  const asked: string[] = [];

  const pictures = start(camera, (taskId) => {
    asked.push(taskId);
    return Promise.resolve(['src/people/page.tsx']);
  });
  const shot = await waitFor(() => camera.shots[0]);
  await pictures.stop();

  expect(asked).toEqual([task.id]);
  expect(shot.route).toBe('/people');
});
