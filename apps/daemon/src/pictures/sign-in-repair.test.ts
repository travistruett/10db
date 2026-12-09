import { readAppPreviewHealth } from '../app-preview-health';
import { AppUrl, type TaskId } from '@10db/contracts';
import { patchProject } from '@10db/db';
import { afterEach, expect, it } from 'vitest';
import { copyAppRuntime } from '../../test/copy-app-runtime';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { FakeCamera } from '../../test/fake-camera';
import { waitFor } from '../../test/fixtures';
import { ManualClock } from '../clock';
import { signInSetupTaskOf } from '../inbox';
import { silentLogger } from '../log';
import { createGateRunner } from '../verify';
import { ShotOutcome } from './camera';
import { createSignInReporter, startPictures } from './index';
import { signInRecordOf } from './sign-in-record';

let h: DeliveryHarness;
afterEach(() => {
  h.close();
});

const MIN = 60_000;

/**
 * The service on a project whose dev login is `command`. Its start-up check is the first check: the project
 * has its login before the service starts, so that check runs and fails at once.
 */
async function runChecks(command: string, camera: FakeCamera) {
  h = createDeliveryHarness({});
  h.state.write((w) =>
    patchProject(w, h.project.id, {
      appUrl: AppUrl.parse('http://127.0.0.1:8801'),
      devLoginCommand: command,
    }),
  );
  const clock = new ManualClock();
  const started: TaskId[] = [];
  const pictures = startPictures({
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
    },
    appAnswers: () => Promise.resolve(true),
    appPreviewHealth: (projectId) => readAppPreviewHealth(h.ctx.state.db, projectId),
    signInReporter: createSignInReporter({ state: h.ctx.state, now: () => clock.now() }),
    signInRepair: {
      dockerAnswers: () => Promise.resolve(null),
      start: (taskId) => started.push(taskId),
    },
    dataDir: h.dataDir,
    clock,
    logger: silentLogger,
    devUi: null,
    picturesNeed: () => null,
  });
  const record = () => signInRecordOf(h.state.db, h.project.id);
  await waitFor(() => record() ?? false);
  /** One more check, `MIN * minutes` on. */
  const checkAfter = async (minutes: number) => {
    clock.advance(minutes * MIN);
    await pictures.checkSignIn(h.project.id);
  };
  return { record, started, checkAfter };
}

// Value: protects=a sign-in that fails the same way is counted once per check and starts exactly one
// repair task, never two, and none once one is open; fails_when=a check's inner and final failure both
// count, a repeat inside ten minutes starts a repair, or a third failure starts another;
// why_new=core: recovery, and the double count was an escaped plan-review finding;
// no_claim=the repair task itself runs, or the card reads well.
it('counts a failed check once and starts one repair after the same failure repeats', async () => {
  const { record, started, checkAfter } = await runChecks(
    'echo "$(date +%T) container 3f9a1c0b77de: no such table"; exit 3',
    new FakeCamera(),
  );
  expect(record()?.repeats).toBe(1);
  expect(started).toEqual([]);

  await checkAfter(10);
  expect(record()?.repeats).toBe(2);
  expect(started).toHaveLength(1);
  // The setting-up card names the task, and its task is open.
  expect(signInSetupTaskOf(h.state.db, h.project.id)).toBe(started[0]);

  await checkAfter(10);
  expect(record()?.repeats).toBe(3);
  expect(started).toHaveLength(1);
});

// Value: protects=a sign-in that works but lands on the wrong page still counts toward a repair;
// fails_when=the check's own sign-in clears the failure record before the page loads, so the count
// restarts at one every check; why_new=escaped bug: code review found the repair could never start
// for a login that signs in and lands elsewhere; no_claim=the repair task itself runs.
it('counts a sign-in that works but lands elsewhere', async () => {
  const camera = new FakeCamera();
  camera.outcomes = [ShotOutcome.Elsewhere, ShotOutcome.Elsewhere];
  const { record, started, checkAfter } = await runChecks(
    'echo http://127.0.0.1:8801/login?t=abc',
    camera,
  );
  expect(record()?.repeats).toBe(1);

  await checkAfter(10);
  expect(record()?.repeats).toBe(2);
  expect(started).toHaveLength(1);
});
