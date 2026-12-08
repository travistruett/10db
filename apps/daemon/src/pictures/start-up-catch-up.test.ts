import { AppUrl } from '@10db/contracts';
import { getPictureVerdict, insertTaskScreen, patchProject, setTaskStatus } from '@10db/db';
import { afterEach, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { FakeCamera } from '../../test/fake-camera';
import { waitFor } from '../../test/fixtures';
import { noisePng, pngImage } from '../../test/png';
import { ManualClock } from '../clock';
import { silentLogger } from '../log';
import { createGateRunner } from '../verify';
import { createSignInReporter, startPictures, writePicture } from './index';

let h: DeliveryHarness;
afterEach(() => {
  h.close();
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
      now: () => Date.now(),
      sessionEnv: () => ({}),
      rules: () => [],
      checkouts: () => [],
      answers: () => Promise.resolve(true),
    },
    signInReporter: createSignInReporter({ state: h.ctx.state }),
    dataDir: h.dataDir,
    clock: new ManualClock(),
    logger: silentLogger,
    devUi: null,
  });
  const verdict = await waitFor(() => getPictureVerdict(h.store.db, task.id) ?? undefined);
  await pictures.stop();

  expect(verdict.routes.map((r) => [r.route, r.verdict])).toEqual([['/people', 'changed']]);
});
