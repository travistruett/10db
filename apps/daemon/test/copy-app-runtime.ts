import { createAppRuntime, type AppRuntime } from '../src/app-runtime';
import type { Clock } from '../src/clock';
import type { DeliveryContext } from '../src/delivery';
import { createCopyTeardown } from '../src/delivery';
import { silentLogger } from '../src/log';
import { createCommandRecorder, type SignInDeps, type StorageState } from '../src/pictures';
import { createGateRunner, type GateRequest, type GateRunner } from '../src/verify';
import type { DeliveryHarness } from './delivery-harness';
import type { CopyNameOf, CopyStacks } from '../src/sandbox';

/**
 * The app runtime of a daemon over the harness's repository: the real gate runner runs the project's commands,
 * and the browser signs in as `signIn` says. An app answers wherever it is told to.
 */
export function copyAppRuntime(
  h: DeliveryHarness,
  signIn: () => Promise<StorageState> | Promise<never>,
  extra: {
    readonly clock?: Clock;
    readonly copyContainers?: DeliveryContext['copyContainers'];
    readonly memory?: Parameters<typeof createAppRuntime>[0]['memory'];
    /** Told each time the runtime asks for the memory to be read again. */
    readonly readMemory?: Parameters<typeof createAppRuntime>[0]['readMemory'];
    /** The browser that takes the first page's picture; absent, a picture is refused. */
    readonly camera?: Parameters<typeof createAppRuntime>[0]['camera'];
    /** Told each command the runtime runs, as the gate runner receives it. */
    readonly onGate?: (request: GateRequest) => void;
    /** Wraps the gate every command goes through: a stand-in for the sandbox that refuses hosts, or a registry of allowed ones. */
    readonly wrapGate?: (inner: GateRunner) => GateRunner;
    /** The commands the sandbox refuses Docker: their result says so, as the gate runner reports it. */
    readonly refusesDocker?: (command: string) => boolean;
    /** The ledger of a pass's running app; absent, no pass app has one. */
    readonly passLedger?: Parameters<typeof createAppRuntime>[0]['passLedger'];
    /** Whether the app answers each time it is asked; absent, it always does. */
    readonly answers?: SignInDeps['answers'];
    /** The Compose stacks the runtime's sign-in and publisher proof read. */
    readonly stacks?: CopyStacks;
    /** The readable copy name used for its Compose project. */
    readonly copyName?: CopyNameOf;
    /** Opens the app process ledger; absent, a test app has no host process proof. */
    readonly openLedger?: Parameters<typeof createAppRuntime>[0]['openLedger'];
    /** The Mac's TCP listeners; absent, there are none. */
    readonly listeners?: SignInDeps['listeners'];
    /** The project's permission rules, as its commands are given them; absent, it has none. */
    readonly rules?: SignInDeps['rules'];
  } = {},
): AppRuntime & { readonly signInDeps: SignInDeps } {
  const real = createGateRunner({ sandbox: null, logger: silentLogger });
  const counted: GateRunner = {
    run: async (request) => {
      extra.onGate?.(request);
      const result = await real.run(request);
      return extra.refusesDocker?.(request.command) === true
        ? { ...result, exitCode: 125, dockerRefused: true }
        : result;
    },
  };
  const gate = extra.wrapGate?.(counted) ?? counted;
  const sessionEnv = () => ({ PATH: '/usr/bin:/bin' });
  const ran = createCommandRecorder(h.state, silentLogger);
  const unused = () => Promise.reject(new Error('no page is loaded here'));
  const signInDeps: SignInDeps = {
    gate,
    camera: { signIn },
    dataDir: h.dataDir,
    now: () => Date.now(),
    sessionEnv,
    rules: extra.rules ?? (() => []),
    checkouts: () => [h.repo],
    answers: extra.answers ?? (() => Promise.resolve(true)),
    listeners: extra.listeners ?? (() => Promise.resolve([])),
    stacks: extra.stacks ?? {
      containersOf: () => Promise.resolve({ containers: [], engineDown: false }),
      stackOnPort: () => Promise.resolve([]),
    },
    copyName: extra.copyName ?? (() => null),
    statusAt: () => Promise.resolve(200),
    ran,
  };
  const runtime = createAppRuntime({
    delivery: {
      ...h.ctx,
      ...(extra.clock === undefined ? {} : { clock: extra.clock }),
      ...(extra.copyContainers === undefined ? {} : { copyContainers: extra.copyContainers }),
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
    camera: extra.camera ?? { shoot: unused },
    daemonPort: () => 4000,
    openLedger: extra.openLedger ?? (() => null),
    passLedger: extra.passLedger ?? (() => null),
    // An idle Mac with no engine and no process to measure.
    memory:
      extra.memory ??
      (() => ({ pressure: 1, engineFreeBytes: null, engineTotalBytes: null, floorBytes: 0 })),
    readMemory: extra.readMemory ?? (() => Promise.resolve()),
    processes: { rows: () => Promise.resolve([]), files: () => Promise.resolve(new Map()) },
    containerMemory: () => Promise.resolve(0),
  });
  return Object.assign(runtime, { signInDeps });
}
