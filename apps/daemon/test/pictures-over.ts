import { readAppPreviewHealth } from '../src/app-preview-health';
import { ManualClock } from '../src/clock';
import { silentLogger } from '../src/log';
import { createSignInReporter, startPictures, type Pictures } from '../src/pictures';
import { createGateRunner } from '../src/verify';
import { copyAppRuntime } from './copy-app-runtime';
import type { DeliveryHarness } from './delivery-harness';
import type { FakeCamera } from './fake-camera';

type Deps = Parameters<typeof startPictures>[0];

/**
 * The pictures service on the harness, shooting with `camera`. Nothing signs in, every command runs for
 * real and every address answers; a test passes what it changes, `signIn` field by field.
 */
export function picturesOver(
  h: DeliveryHarness,
  camera: FakeCamera,
  {
    signIn,
    appRuntime,
    signInReporter,
    ...overrides
  }: Partial<Omit<Deps, 'signIn'>> & { readonly signIn?: Partial<Deps['signIn']> } = {},
): Pictures {
  return startPictures({
    state: h.state,
    bus: h.bus,
    camera,
    appRuntime: appRuntime ?? copyAppRuntime(h, () => Promise.reject(new Error('no sign-in here'))),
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
      listeners: () => Promise.resolve([]),
      stacks: {
        containersOf: () => Promise.resolve({ containers: [], engineDown: false }),
        stackOnPort: () => Promise.resolve([]),
      },
      copyName: () => null,
      statusAt: () => Promise.resolve(200),
      ...signIn,
    },
    signInReporter: signInReporter ?? createSignInReporter({ state: h.state }),
    appPreviewHealth: (projectId) => readAppPreviewHealth(h.state.db, projectId),
    dataDir: h.dataDir,
    clock: new ManualClock(),
    logger: silentLogger,
    devUi: null,
    picturesNeed: () => null,
    ...overrides,
  });
}
