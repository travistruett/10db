import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readAppPreviewHealth } from '../app-preview-health';
import { AppUrl, CopyStep, type BatchId, type TaskId } from '@10db/contracts';
import {
  insertBatch,
  insertLocalCopy,
  insertWorkstream,
  patchLocalCopy,
  patchProject,
} from '@10db/db';
import { afterEach, expect, it } from 'vitest';
import { copyAppRuntime } from '../../test/copy-app-runtime';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { FakeCamera } from '../../test/fake-camera';
import { ManualClock } from '../clock';
import { silentLogger } from '../log';
import { createGateRunner } from '../verify';
import { copyOfTask, createSignInReporter, startPictures, type TaskCopy } from './index';

let h: DeliveryHarness;
afterEach(() => {
  h.close();
});

/** The service on a project whose dev login is `command`, with no start-up check to race it. */
function pictures(
  command: string | null,
  camera: FakeCamera = new FakeCamera(),
  ran: unknown[] = [],
) {
  h = createDeliveryHarness({});
  h.state.write((w) =>
    patchProject(w, h.project.id, {
      appUrl: AppUrl.parse('http://127.0.0.1:8801'),
      devLoginCommand: command,
    }),
  );
  const clock = new ManualClock();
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
      now: () => clock.now().getTime(),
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
      ran: (...run) => {
        ran.push(run);
      },
    },
    appAnswers: () => Promise.resolve(true),
    appPreviewHealth: (projectId) => readAppPreviewHealth(h.ctx.state.db, projectId),
    signInReporter: createSignInReporter({ state: h.ctx.state, now: () => clock.now() }),
    signInRepair: { dockerAnswers: () => Promise.resolve(null), start: () => undefined },
    dataDir: h.dataDir,
    clock,
    logger: silentLogger,
    devUi: null,
    picturesNeed: () => null,
  });
}

// Value: protects=Open in Browser lands the builder signed in: the project's dev login runs and its
// printed address comes back with the page's route as `next`, and a project with no login or a failing
// one answers a sentence that holds no token; fails_when=the link is the bare address, drops the token
// or the route, or a failure's answer carries the printed address; why_new=core: sign-in, and the
// builder's own browser opened the app signed out in QA; no_claim=the app honors `next`, or the shell
// opens the link.
it('answers the dev login address with the page as next, and no token on a failure', async () => {
  const signed = await pictures('echo http://127.0.0.1:8801/dev-login?t=secret').browserSignIn(
    h.project.id,
    '/accounts',
  );
  expect(signed).toEqual({
    ok: true,
    url: 'http://127.0.0.1:8801/dev-login?t=secret&next=%2Faccounts',
  });

  const failed = await pictures(
    'echo http://127.0.0.1:8801/dev-login?t=secret; exit 3',
  ).browserSignIn(h.project.id, '/accounts');
  expect(failed).toEqual({ ok: false, problem: 'The dev login command failed (exit 3)' });

  const none = await pictures(null).browserSignIn(h.project.id, '/accounts');
  expect(none).toEqual({ ok: false, problem: 'The project has no dev login command' });
});

const COPY_APP = AppUrl.parse('http://127.0.0.1:8802');
const COOKIE = {
  name: 'session',
  value: 'x',
  domain: '127.0.0.1',
  path: '/',
  expires: -1,
  httpOnly: true,
  secure: false,
  sameSite: 'Lax',
} as const;

/** A task whose newest run works in a standing local copy of the harness's repository. */
function taskInCopy(): { taskId: TaskId; batchId: BatchId; copy: TaskCopy } {
  const task = h.addTask('Check the copy');
  const batchId = h.state.write((w) => {
    const batch = insertBatch(w, {
      projectId: h.project.id,
      title: 'copy',
      baseBranch: 'main',
      worktreePath: h.repo,
    });
    insertLocalCopy(w, { batchId: batch.id, teardownCommand: 'true' });
    insertWorkstream(w, task.id, {
      batchId: batch.id,
      first: { model: 'claude-sonnet-5-5', effort: 'medium' },
    });
    return batch.id;
  });
  const copy = copyOfTask(h.state.db, task.id);
  if (copy === null) throw new Error('the task works in no copy');
  return { taskId: task.id, batchId, copy };
}

// Value: protects=a QA lane's copy browser signs in with the copy's saved dev login, its state cut to the
// copy app's host, with nothing written under the browser folder, no run recorded, absent and failed told
// apart in fixed words, and a retired copy, a changed command or an app the runtime's launch does not
// serve refused; fails_when=the lane state is written or recorded, cookies of another host reach the
// lane, a failure carries the token, the login runs or answers its state on proof of the copy alone, or a
// run for an old command or a gone copy seeds the browser; why_new=core: sign-in secrets and browser reach;
// no_claim=the real browser honours the cookie, or the app's own login works.
it("signs a copy's QA browser in to the copy's app and keeps nothing", async () => {
  const camera = new FakeCamera();
  camera.signInState = {
    cookies: [
      { ...COOKIE, domain: '127.0.0.1' },
      { ...COOKIE, domain: 'other.localhost' },
    ],
    origins: [
      { origin: COPY_APP, localStorage: [] },
      { origin: 'http://127.0.0.1:8801', localStorage: [] },
    ],
  };
  const ran: unknown[] = [];
  const service = pictures(`echo ${COPY_APP}/login?t=secret`, camera, ran);
  const { taskId, batchId, copy } = taskInCopy();
  const site = { taskId, appUrl: COPY_APP, copy };
  const signal = new AbortController().signal;
  const held = () => Promise.resolve(true);
  const notHeld = { kind: 'failed', problem: "10db no longer holds the copy's app" };

  // An app the runtime's launch does not serve gets no login: the command never runs, though the copy stands.
  expect(
    await service.laneCopySignIn(h.project.id, site, () => Promise.resolve(false), signal),
  ).toEqual(notHeld);
  expect(camera.signIns).toEqual([]);

  expect(await service.laneCopySignIn(h.project.id, site, held, signal)).toEqual({
    kind: 'signed-in',
    state: {
      cookies: [{ ...COOKIE, domain: '127.0.0.1' }],
      origins: [{ origin: COPY_APP, localStorage: [] }],
    },
  });
  expect(camera.signIns).toEqual([`${COPY_APP}/login?t=secret`]);

  // An app that stopped or changed hands while the login ran: its state is handed to nobody.
  const answers = [true, false];
  expect(
    await service.laneCopySignIn(
      h.project.id,
      site,
      () => Promise.resolve(answers.shift() ?? false),
      signal,
    ),
  ).toEqual(notHeld);
  // Proof is read again after the command prints its credential, before that address reaches a browser.
  expect(camera.signIns).toHaveLength(1);
  // No kept state, no token log left and no run recorded for Settings.
  expect(readdirSync(join(h.dataDir, 'browser', h.project.id))).toEqual([]);
  expect(ran).toEqual([]);

  h.state.write((w) =>
    patchProject(w, h.project.id, { devLoginCommand: `echo ${COPY_APP}/login?t=secret; exit 3` }),
  );
  const failed = await service.laneCopySignIn(h.project.id, site, held, signal);
  expect(failed).toEqual({ kind: 'failed', problem: 'The dev login command failed (exit 3)' });

  h.state.write((w) => patchProject(w, h.project.id, { devLoginCommand: null }));
  expect(await service.laneCopySignIn(h.project.id, site, held, signal)).toEqual({
    kind: 'no-dev-login',
  });

  // A command changed while it runs is stopped, and its state is not handed out.
  h.state.write((w) =>
    patchProject(w, h.project.id, { devLoginCommand: `/bin/sleep 30; echo ${COPY_APP}/login` }),
  );
  const changed = service.laneCopySignIn(h.project.id, site, held, signal);
  h.state.write((w) =>
    patchProject(w, h.project.id, { devLoginCommand: `echo ${COPY_APP}/login?t=new` }),
  );
  expect(await changed).toEqual({ kind: 'failed', problem: 'The dev login was stopped' });

  // A retired copy is not signed in to.
  h.state.write((w) => patchLocalCopy(w, batchId, { step: CopyStep.Retired }));
  expect(await service.laneCopySignIn(h.project.id, site, held, signal)).toEqual({
    kind: 'failed',
    problem: 'The copy is gone',
  });
  expect(camera.signIns).toHaveLength(1);
  expect(readdirSync(join(h.dataDir, 'browser', h.project.id))).toEqual([]);
});
