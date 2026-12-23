import { randomBytes } from 'node:crypto';
import {
  ConflictError,
  DomainError,
  ReviewRoadFailure,
  ReviewRouterState,
  RouterSetupStep,
  UpstreamError,
  type RouterSetupDto,
} from '@10db/contracts';
import { pause, type Clock } from '../clock';
import type { Logger } from '../log';
import { outboundFetch } from '../outbound';
import type { Tunnel } from '../review-tunnel';
import { findRouters, putSetupKey } from './cloudflare-account';
import {
  openCloudflareSignIn,
  revokeCloudflareToken,
  type CloudflareSignIn,
  type CloudflareToken,
} from './cloudflare-sign-in';
import type { RouterConnection } from './router-connection';

/** What Set Up Review Links does for the 10db window (`/review-router/setup`). */
export interface RouterSetup {
  status(): RouterSetupDto;
  /** Opens a sign-in, or answers the one that waits. */
  start(): Promise<RouterSetupDto>;
  /** Ends a sign-in or a search, or clears an outcome; refused while this Mac is being connected. */
  cancel(): Promise<RouterSetupDto>;
  stop(): Promise<void>;
}

const IDLE: RouterSetupDto = {
  step: RouterSetupStep.Idle,
  authorizeUrl: null,
  accounts: [],
  domains: [],
  domain: null,
  message: null,
};

/** How long a sign-in is held for a slow download; another Connect waits on the same one. */
const DOWNLOAD_WAIT_MS = 60_000;

/** One sign-in and what 10db does with it. */
interface Run {
  view: RouterSetupDto;
  readonly signIn: CloudflareSignIn;
  /** The pinned `cloudflared`, fetched while the builder is on Cloudflare's page. */
  readonly prepared: Promise<unknown>;
  /** Cancel, or the daemon stopping: ends the sign-in and the search. */
  readonly abort: AbortController;
  /** Settles once the sign-in is given up and this Mac is connected or not; a test goes on after it. */
  work: Promise<void>;
}

/**
 * Set Up Review Links: one sign-in to Cloudflare, then 10db finds the review router, puts a new setup key on it,
 * gives the sign-in up and connects this Mac with that key. The sign-in lives in memory, and every way out of a run
 * revokes it before anything is sent to the router.
 */
export function createRouterSetup(deps: {
  connection: RouterConnection;
  tunnel: Tunnel;
  clock: Clock;
  logger: Logger;
  fetch?: typeof fetch;
  /** The sign-in's port, but in a test, which passes 0. */
  port?: number;
}): RouterSetup {
  const fetchFn = deps.fetch ?? outboundFetch;
  const log = deps.logger;
  let current: Run | null = null;
  let opening: Promise<RouterSetupDto> | null = null;
  const stopping = new AbortController();
  const working = new Set<Promise<void>>();

  function status(): RouterSetupDto {
    const view = current?.view ?? IDLE;
    // Ready is said only of a connected Mac.
    return view.step === RouterSetupStep.Ready &&
      deps.connection.status().state !== ReviewRouterState.Connected
      ? IDLE
      : view;
  }

  function move(run: Run, change: Partial<RouterSetupDto> & { step: RouterSetupStep }): void {
    run.view = { ...run.view, authorizeUrl: null, ...change };
    log.info({ step: change.step }, 'review links setup');
  }

  async function giveUp(token: CloudflareToken): Promise<void> {
    try {
      await revokeCloudflareToken(fetchFn, token);
    } catch (error) {
      // It ends by itself soon; only the failure's own words are kept.
      log.warn(
        { reason: error instanceof DomainError ? error.message : 'unknown' },
        'the Cloudflare sign-in was not revoked',
      );
    }
  }

  /** Whether the download is done, waited for no longer than a sign-in should be held; throws once cancelled. */
  async function preparedInTime(run: Run): Promise<boolean> {
    const done = new AbortController();
    try {
      const inTime = await Promise.race([
        run.prepared.then(() => true),
        pause(deps.clock, DOWNLOAD_WAIT_MS, AbortSignal.any([run.abort.signal, done.signal])).then(
          () => false,
        ),
      ]);
      run.abort.signal.throwIfAborted();
      return inTime;
    } finally {
      done.abort();
    }
  }

  /** The sign-in to the connected Mac; false when the accounts hold no router. */
  async function connect(run: Run): Promise<boolean> {
    let token: CloudflareToken | null = await run.signIn.token;
    try {
      run.abort.signal.throwIfAborted();
      move(run, { step: RouterSetupStep.Finding });
      const scan = await findRouters(fetchFn, token.access, run.abort.signal);
      const [router, another] = scan.routers;
      const found = { accounts: [...scan.accounts], domains: [...scan.domains] };
      if (router === undefined) {
        move(run, { step: RouterSetupStep.Missing, ...found });
        return false;
      }
      if (another !== undefined)
        throw new ConflictError(
          'More than one of those accounts has a link service. Connect again and tick only the one you want to use.',
        );
      move(run, { step: RouterSetupStep.Finding, ...found, domain: router.domain });
      if (!(await preparedInTime(run)))
        throw new UpstreamError(
          '10db is still downloading the program that carries links to this Mac. Wait a minute, then press Connect Cloudflare again.',
        );
      // Nothing is changed at the router for a Connect that can't happen.
      const refused = deps.connection.connectRefusal();
      if (refused !== null) throw refused;
      run.abort.signal.throwIfAborted();
      // From here it finishes by itself: the router's key changes.
      move(run, { step: RouterSetupStep.Connecting });
      const setupKey = randomBytes(32).toString('base64url');
      await putSetupKey(fetchFn, token.access, router, setupKey);
      const done = token;
      token = null;
      await giveUp(done);
      await deps.connection.connect(
        { address: router.address, setupKey },
        { keyJustSet: true, signal: stopping.signal },
      );
      return true;
    } finally {
      if (token !== null) await giveUp(token);
    }
  }

  /** The Mac is connected whatever the test finds, so a test that fails ends Ready too, its result on the connection. */
  async function test(run: Run): Promise<void> {
    move(run, { step: RouterSetupStep.Testing });
    try {
      const first = await deps.connection.test();
      // Cloudflare can take a few minutes to reach a new tunnel.
      if (first.failure === ReviewRoadFailure.TunnelNotReached) await deps.connection.test();
    } catch (error) {
      log.warn({ err: error }, 'the setup could not test a link');
    }
    move(run, { step: RouterSetupStep.Ready });
  }

  async function follow(run: Run): Promise<void> {
    try {
      if (await connect(run)) void test(run);
    } catch (error) {
      if (run.abort.signal.aborted) return;
      if (!(error instanceof DomainError))
        log.error(
          { name: error instanceof Error ? error.name : typeof error },
          'the review links setup stopped',
        );
      move(run, {
        step: RouterSetupStep.Stopped,
        message:
          error instanceof DomainError
            ? error.message
            : 'Something went wrong in 10db while it connected. Try again.',
      });
    }
  }

  async function open(): Promise<RouterSetupDto> {
    const signIn = await openCloudflareSignIn({
      fetch: fetchFn,
      clock: deps.clock,
      ...(deps.port === undefined ? {} : { port: deps.port }),
    });
    const prepared = deps.tunnel.prepare().catch((error: unknown) => {
      throw new UpstreamError(
        `10db couldn't download the program that carries links to this Mac: ${error instanceof Error ? error.message : 'unknown error'}. Check your connection and try again.`,
      );
    });
    // Read once the router is found; a sign-in that ends before then leaves it unread.
    prepared.catch(() => undefined);
    const run: Run = {
      view: { ...IDLE, step: RouterSetupStep.Waiting, authorizeUrl: signIn.url },
      signIn,
      prepared,
      abort: new AbortController(),
      work: Promise.resolve(),
    };
    run.abort.signal.addEventListener('abort', () => {
      signIn.cancel();
    });
    run.work = follow(run).finally(() => {
      working.delete(run.work);
    });
    working.add(run.work);
    current = run;
    if (stopping.signal.aborted) run.abort.abort();
    log.info({ step: RouterSetupStep.Waiting }, 'review links setup');
    return status();
  }

  async function start(): Promise<RouterSetupDto> {
    if (opening !== null) return opening;
    switch (status().step) {
      case RouterSetupStep.Waiting:
        return status();
      case RouterSetupStep.Finding:
      case RouterSetupStep.Connecting:
        throw new ConflictError('10db is setting up review links already. Wait for it to finish.');
      case RouterSetupStep.Idle:
      case RouterSetupStep.Testing:
      case RouterSetupStep.Ready:
      case RouterSetupStep.Missing:
      case RouterSetupStep.Stopped:
        break;
    }
    const refused = deps.connection.connectRefusal();
    if (refused !== null) throw refused;
    opening = open().finally(() => {
      opening = null;
    });
    return opening;
  }

  async function cancel(): Promise<RouterSetupDto> {
    // A sign-in still opening is ended too.
    await opening?.catch(() => undefined);
    const run = current;
    if (run === null) return status();
    if (run.view.step === RouterSetupStep.Connecting)
      throw new ConflictError('10db is connecting this Mac. Wait for it to finish.');
    // A test goes on by itself: the Mac is connected.
    current = null;
    run.abort.abort();
    // Its listener is closed and its sign-in given up before another starts.
    await run.work;
    return status();
  }

  return {
    status,
    start,
    cancel,
    async stop() {
      stopping.abort();
      current?.abort.abort();
      await opening?.catch(() => undefined);
      await Promise.all(working);
    },
  };
}
