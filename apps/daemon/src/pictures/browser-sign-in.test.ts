import { readAppPreviewHealth } from '../app-preview-health';
import { AppUrl } from '@10db/contracts';
import { patchProject } from '@10db/db';
import { afterEach, expect, it } from 'vitest';
import { copyAppRuntime } from '../../test/copy-app-runtime';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { FakeCamera } from '../../test/fake-camera';
import { ManualClock } from '../clock';
import { silentLogger } from '../log';
import { createGateRunner } from '../verify';
import { createSignInReporter, startPictures } from './index';

let h: DeliveryHarness;
afterEach(() => {
  h.close();
});

/** The service on a project whose dev login is `command`, with no start-up check to race it. */
function pictures(command: string | null) {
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
    camera: new FakeCamera(),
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
