import { createAppRuntime, type AppRuntime } from '../src/app-runtime';
import { createCopyTeardown } from '../src/delivery';
import { silentLogger } from '../src/log';
import { createCommandRecorder, type SignInDeps } from '../src/pictures';
import { createGateRunner } from '../src/verify';
import type { DeliveryHarness } from './delivery-harness';

/**
 * The app runtime of a daemon over the harness's repository: the real gate runner runs the project's commands,
 * and the browser signs in as `signIn` says. An app answers wherever it is told to.
 */
export function copyAppRuntime(
  h: DeliveryHarness,
  signIn: () => Promise<{ cookies: []; origins: [] }> | Promise<never>,
): AppRuntime & { readonly signInDeps: SignInDeps } {
  const gate = createGateRunner({ sandbox: null, logger: silentLogger });
  const sessionEnv = () => ({ PATH: '/usr/bin:/bin' });
  const ran = createCommandRecorder(h.state, silentLogger);
  const unused = () => Promise.reject(new Error('no page is loaded here'));
  const signInDeps: SignInDeps = {
    gate,
    camera: { signIn },
    dataDir: h.dataDir,
    now: () => Date.now(),
    sessionEnv,
    rules: () => [],
    checkouts: () => [h.repo],
    answers: () => Promise.resolve(true),
    ran,
  };
  const runtime = createAppRuntime({
    delivery: {
      ...h.ctx,
      copyTeardown: createCopyTeardown({
        gate,
        clock: h.ctx.clock,
        dataDir: h.dataDir,
        logger: silentLogger,
        timeoutMs: 20_000,
        sessionEnv,
        rules: () => [],
        checkouts: () => [h.repo],
        ran,
      }),
    },
    dataDir: h.dataDir,
    signIn: signInDeps,
    camera: { shoot: unused },
    daemonPort: () => 4000,
    openLedger: () => null,
  });
  return Object.assign(runtime, { signInDeps });
}
