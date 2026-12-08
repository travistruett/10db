import { AppUrl, type TaskId } from '@10db/contracts';
import { patchProject } from '@10db/db';
import { afterEach, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { FakeCamera } from '../../test/fake-camera';
import { ManualClock } from '../clock';
import { signInSetupTaskOf } from '../inbox';
import { silentLogger } from '../log';
import { createGateRunner } from '../verify';
import { createSignInReporter, signInRecordOf, startPictures } from './index';

let h: DeliveryHarness;
afterEach(() => {
  h.close();
});

const MIN = 60_000;

// Value: protects=a sign-in that fails the same way is counted once per check and starts exactly one
// repair task, never two, and none once one is open; fails_when=a check's inner and final failure both
// count, a repeat inside ten minutes starts a repair, or a third failure starts another;
// why_new=core: recovery, and the double count was an escaped plan-review finding;
// no_claim=the repair task itself runs, or the card reads well.
it('counts a failed check once and starts one repair after the same failure repeats', async () => {
  h = createDeliveryHarness({});
  const clock = new ManualClock();
  const started: TaskId[] = [];
  const pictures = startPictures({
    state: h.ctx.state,
    bus: h.bus,
    camera: new FakeCamera(),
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
    },
    appAnswers: () => Promise.resolve(true),
    signInReporter: createSignInReporter({ state: h.ctx.state, now: () => clock.now() }),
    signInRepair: {
      dockerAnswers: () => Promise.resolve(null),
      start: (taskId) => started.push(taskId),
    },
    dataDir: h.dataDir,
    clock,
    logger: silentLogger,
    devUi: null,
  });
  // The start-up check finds nothing to check; the project gets its login afterwards.
  await new Promise((resolve) => setImmediate(resolve));
  h.state.write((w) =>
    patchProject(w, h.project.id, {
      appUrl: AppUrl.parse('http://127.0.0.1:8801'),
      devLoginCommand: 'echo "$(date +%T) container 3f9a1c0b77de: no such table"; exit 3',
    }),
  );
  const record = () => signInRecordOf(h.state.db, h.project.id);

  await pictures.checkSignIn(h.project.id);
  expect(record()?.repeats).toBe(1);
  expect(started).toEqual([]);

  clock.advance(10 * MIN);
  await pictures.checkSignIn(h.project.id);
  expect(record()?.repeats).toBe(2);
  expect(started).toHaveLength(1);
  // The setting-up card names the task, and its task is open.
  expect(signInSetupTaskOf(h.state.db, h.project.id)).toBe(started[0]);

  clock.advance(10 * MIN);
  await pictures.checkSignIn(h.project.id);
  expect(record()?.repeats).toBe(3);
  expect(started).toHaveLength(1);
});
