import { chmod, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { ProjectId, SessionId } from '@10db/contracts';
import type { Clock, Timer } from '../clock';
import type { Logger } from '../log';
import {
  BROWSER_CLOSE_MS,
  BROWSER_IDLE_MS,
  BrowserStuckError,
  DeadlineError,
  launchOptions,
  APP_NOT_HELD_PROBLEM,
  APP_NOT_PROVEN_PROBLEM,
  NO_LEDGER_PROBLEM,
  openBrowserLedger,
  withDeadline,
  type BrowserLaunches,
  type BrowserLedger,
  type LaneCopySite,
  type LaneSignIn,
  type StorageState,
} from '../pictures';
import {
  ledgerMemberKeys,
  type LaneProcessFailure,
  type LaneProcessSetup,
  type LedgerSweep,
} from '../sandbox';
import type { LaneDriver, LaunchLaneDriver } from './driver';
import { startLaneProxy, type LaneProxy } from './lane-proxy';
import { signedInPin, type SignedInPin } from './lane-reach';
import { createPortOwner, type PortOwner, type PortReaders } from './port-owner';
import type { LaneBrowserSession } from './session';

/** How long any one call may take, counted from its arrival, a wait behind another call included. */
export const CALL_DEADLINE_MS = 60_000;
/** How long a call waits for the pinned build to be found before it answers "fetching". */
const BUILD_CHECK_MS = 1_000;
/** How long a call waits for the browser's sign-in before it answers "signing in". */
const SIGN_IN_CHECK_MS = 1_000;
const FETCHING = '10db is fetching its browser; try again in a minute';
const FRESH_BROWSER = 'a fresh browser: no cookies from earlier sessions';
const IDLE_CLOSED =
  'The browser closed after five idle minutes, so its cookies were cleared; sign in again.';
const STOPPED = 'the browser had stopped, so its cookies were cleared; sign in again';
const RESTARTED =
  'the browser was restarted after a stuck page, so its cookies were cleared; sign in again';
const COPY_SAVES_NO_LOGIN = 'this copy saves no dev login, so the browser starts signed out';
const COULD_NOT_SIGN_IN = '10db could not sign this browser in: ';
const APP_LOST =
  "the copy's app stopped or changed, so the signed-in browser was closed and its cookies were cleared";

/** A call can't be run; the message is what the lane is told. */
export class LaneBrowserError extends Error {
  override readonly name = 'LaneBrowserError';
}

export interface LaneBrowsers {
  /**
   * Runs one call on the session's browser, launching it and its proxy first when closed, after any call of
   * the session in flight, all within `CALL_DEADLINE_MS`; `notes` gets "cookies were cleared" after an idle
   * close. Throws `LaneBrowserError` with the answer's words.
   */
  use<T>(
    session: LaneBrowserSession,
    signal: AbortSignal,
    fn: (driver: LaneDriver, proxy: LaneProxy, notes: string[]) => Promise<T>,
  ): Promise<T>;
  /** Closes the session's browser and proxy; a call in flight answers "the session ended". */
  end(sessionId: SessionId): Promise<void>;
  /** Shutdown: ends every session's browser and refuses later calls. */
  close(): Promise<void>;
}

interface Running {
  readonly revoked: () => boolean;
  readonly check: () => Promise<void>;
  readonly driver: LaneDriver;
  readonly proxy: LaneProxy;
  readonly ledger: BrowserLedger;
}

interface Entry {
  /** Every call, launch, idle close and end of the session runs after the one before it. */
  queue: Promise<unknown>;
  running: Running | null;
  idle: Timer | null;
  /** Aborted when the session ends or the daemon stops. */
  readonly end: AbortController;
  launchedBefore: boolean;
  /** What the next call is told about the browser it finds. */
  carry: string[];
  /** The sign-in a builder-app or copy session's launch waits on, kept while it runs; never settles with a rejection. */
  signingIn: Promise<LaneSignIn> | null;
}

/** Read through a call: the entry may end, and the daemon close, while a call awaits. */
const isEnded = (entry: Entry): boolean => entry.end.signal.aborted;

const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** The driver as one call sees it: each method also stops when the call's deadline or session ends. */
function boundTo(driver: LaneDriver, call: AbortSignal, msLeft: () => number): LaneDriver {
  const joined = (signal: AbortSignal): AbortSignal => AbortSignal.any([signal, call]);
  return {
    open: (url, viewport, signal) => driver.open(url, viewport, joined(signal), msLeft),
    snapshot: (signal) => driver.snapshot(joined(signal)),
    act: (input, signal) => driver.act(input, joined(signal)),
    upload: (ref, files, via, signal) => driver.upload(ref, files, via, joined(signal)),
    screenshot: (fullPage, signal) => driver.screenshot(fullPage, joined(signal)),
    isConnected: () => driver.isConnected(),
    close: () => driver.close(),
  };
}

export function createLaneBrowsers(deps: {
  readonly dataDir: string;
  readonly ledgers: { readonly sweep: LedgerSweep; readonly root: string } | null;
  readonly processes: LaneProcessSetup;
  readonly launches: BrowserLaunches;
  /** The pinned build, shared with pictures: one fetch, and whether it is fetching now. */
  readonly build: { ready(): Promise<string>; fetching(): boolean };
  readonly launch: LaunchLaneDriver;
  /** Signs a builder-app session's browser in; absent, it launches unsigned. */
  readonly signIn?: (projectId: ProjectId, signal: AbortSignal) => Promise<LaneSignIn>;
  /**
   * Signs a copy session's browser in to the copy's app; absent, it launches unsigned. `held` answers
   * whether the runtime's own launch serves the app's address now, and must be true before the login
   * runs and before its state is answered.
   */
  readonly copySignIn?: (
    projectId: ProjectId,
    site: LaneCopySite,
    held: () => Promise<boolean>,
    signal: AbortSignal,
  ) => Promise<LaneSignIn>;
  readonly readers: PortReaders;
  readonly daemonPort: () => number | null;
  readonly clock: Clock;
  readonly logger: Logger;
}): LaneBrowsers {
  const logger = deps.logger.child({ module: 'lane-browser' });
  const launches = deps.launches;
  const entries = new Map<SessionId, Entry>();
  /** Sessions that ended, by id, for the daemon's life: a late call never launches. */
  const ended = new Set<SessionId>();
  let closed = false;
  const isClosed = (): boolean => closed;

  const runningOf = (): Running[] =>
    [...entries.values()].flatMap((entry) => (entry.running === null ? [] : [entry.running]));
  const proxyPorts = (): ReadonlySet<number> =>
    new Set(runningOf().map((running) => running.proxy.port));
  const browserPids = (): ReadonlySet<number> =>
    new Set(runningOf().flatMap((running) => [...running.ledger.pids()]));

  function enqueue<T>(entry: Entry, job: () => Promise<T>): Promise<T> {
    const run = entry.queue.then(job, job);
    entry.queue = run.catch(() => undefined);
    return run;
  }

  /** Closes what the entry runs; safe to run again or beside a queued shut. */
  async function shutBrowser(entry: Entry, sessionId: SessionId, why: string): Promise<void> {
    const running = entry.running;
    entry.running = null;
    entry.idle?.cancel();
    entry.idle = null;
    if (running === null) return;
    try {
      await withDeadline(
        deps.clock,
        BROWSER_CLOSE_MS,
        () => running.driver.close(),
        () => undefined,
      );
    } catch (error) {
      logger.warn(
        { sessionId, err: message(error) },
        'the lane browser did not close cleanly; its processes are stopped from its ledger',
      );
    }
    // Stops whatever of the browser still runs, the browser itself when its close never ended.
    await running.ledger.end();
    await running.proxy.close();
    logger.info({ sessionId, why }, 'closed the lane browser');
  }

  /** A port owner for one browser launch, or for one proof that the runtime holds a pinned app. */
  const ownerFor = (
    session: LaneBrowserSession,
    ledgerRoot: string,
    pin: SignedInPin | null,
    onLost?: () => void,
  ): PortOwner =>
    createPortOwner(
      {
        clock: deps.clock,
        readers: deps.readers,
        daemonPort: deps.daemonPort,
        proxyPorts,
        browserPids,
        laneMembers: () => ledgerMemberKeys(ledgerRoot),
      },
      session,
      pin,
      onLost,
    );

  const sessionDir = (sessionId: SessionId): string =>
    join(deps.dataDir, 'browser', 'lanes', sessionId);

  async function shutEntry(entry: Entry, sessionId: SessionId, why: string): Promise<void> {
    await shutBrowser(entry, sessionId, why);
    await rm(sessionDir(sessionId), { recursive: true, force: true });
  }

  /**
   * A builder-app session's sign-in, waited on up to `SIGN_IN_CHECK_MS`: the state to seed the browser
   * with and the note that says what happened. The run goes on past the wait, and the next call joins it.
   * Never logs the state.
   */
  async function signInFor(
    entry: Entry,
    session: LaneBrowserSession,
    ledgerRoot: string,
    signal: AbortSignal,
  ): Promise<{
    readonly state: StorageState | undefined;
    readonly note: string | null;
    /** The one origin a browser seeded with a copy's sign-in reaches; null when it reaches as before. */
    readonly pin: SignedInPin | null;
    readonly held?: () => Promise<boolean>;
  }> {
    const unsigned = { state: undefined, note: null, pin: null } as const;
    const builderApp = session.builderApp;
    const signIn = deps.signIn;
    const copySite = session.copySignIn;
    const runtimeApp = session.runtimeApp;
    const copySignIn = deps.copySignIn;
    let app: {
      readonly appUrl: string;
      readonly pin: SignedInPin | null;
      /** In a copy, the proof read again before a settled sign-in's state seeds a browser. */
      readonly held: (() => Promise<boolean>) | null;
    };
    let start: () => Promise<LaneSignIn>;
    if (builderApp !== null && signIn !== undefined) {
      app = { appUrl: builderApp.appUrl, pin: null, held: null };
      start = () => signIn(session.projectId, entry.end.signal);
    } else if (
      builderApp === null &&
      copySite !== null &&
      runtimeApp !== null &&
      copySignIn !== undefined
    ) {
      const pin = signedInPin(copySite.appUrl);
      // The address to sign in at must be the one whose listeners the runtime's ledger can prove.
      if (pin === null || pin.port !== runtimeApp.port || runtimeApp.publisherRefused === true) {
        return { ...unsigned, note: `${COULD_NOT_SIGN_IN}${APP_NOT_PROVEN_PROBLEM}` };
      }
      // Each proof reads afresh, under the signed-in rule: the lane's own allowance, a builder's app, a
      // compose stack and a kept verdict never stand in for the runtime's launch.
      const held = async (): Promise<boolean> =>
        (await ownerFor(session, ledgerRoot, pin).check(pin.port)).kind === 'owned';
      app = { appUrl: copySite.appUrl, pin, held };
      start = () => copySignIn(session.projectId, copySite, held, entry.end.signal);
    } else return unsigned;
    entry.signingIn ??= start().catch((): LaneSignIn => ({
      kind: 'failed',
      problem: '10db could not sign the browser in',
    }));
    const pending = entry.signingIn;
    let result: LaneSignIn;
    try {
      result = await withDeadline(
        deps.clock,
        SIGN_IN_CHECK_MS,
        () => pending,
        () => undefined,
        signal,
      );
    } catch (error) {
      if (error instanceof DeadlineError) {
        throw new LaneBrowserError(
          `10db is signing the browser in to ${app.appUrl}; try again in a minute`,
        );
      }
      throw new LaneBrowserError('the session ended');
    }
    // Settled: a relaunch asks again, reading the kept state fresh or, in a copy, signing in afresh.
    entry.signingIn = null;
    const inCopy = app.pin !== null;
    switch (result.kind) {
      case 'signed-in':
        // A settled sign-in may have waited past a call: its state is handed over only while the runtime
        // still serves the app, read afresh now.
        if (app.held !== null && !(await app.held().catch(() => false))) {
          return { ...unsigned, note: `${COULD_NOT_SIGN_IN}${APP_NOT_HELD_PROBLEM}` };
        }
        return {
          state: result.state,
          note: inCopy
            ? `10db signed this browser in to ${app.appUrl} as the copy's dev-login test user; while signed in it reaches only that address, written exactly so`
            : `10db signed this browser in to ${app.appUrl} as the project's dev-login test user`,
          pin: app.pin,
          ...(app.held === null ? {} : { held: app.held }),
        };
      case 'failed':
        return {
          state: undefined,
          note: `${COULD_NOT_SIGN_IN}${result.problem}`,
          pin: null,
        };
      case 'no-dev-login':
        return { ...unsigned, note: inCopy ? COPY_SAVES_NO_LOGIN : null };
    }
  }

  async function launchBrowser(
    entry: Entry,
    session: LaneBrowserSession,
    signal: AbortSignal,
  ): Promise<Running> {
    const ledgers = deps.ledgers;
    if (ledgers === null) throw new LaneBrowserError(NO_LEDGER_PROBLEM);
    if (deps.build.fetching()) throw new LaneBrowserError(FETCHING);
    // A build that is not at hand downloads in the background (up to 15 min): the call answers
    // "fetching" instead of holding the queue, which a session's end waits behind.
    const pending = deps.build.ready();
    let exe: string;
    try {
      exe = await withDeadline(
        deps.clock,
        BUILD_CHECK_MS,
        () => pending,
        () => undefined,
        signal,
      );
    } catch (error) {
      pending.catch(() => undefined);
      if (error instanceof DeadlineError) throw new LaneBrowserError(FETCHING);
      if (signal.aborted) throw new LaneBrowserError('the session ended');
      throw new LaneBrowserError(`10db's browser could not be fetched: ${message(error)}`);
    }
    if (isClosed() || isEnded(entry)) throw new LaneBrowserError('the session ended');
    const signedIn = await signInFor(entry, session, ledgers.root, signal);
    if (isClosed() || isEnded(entry)) throw new LaneBrowserError('the session ended');
    const artifactsDir = join(sessionDir(session.sessionId), 'artifacts');
    await mkdir(artifactsDir, { recursive: true, mode: 0o700 });
    await chmod(artifactsDir, 0o700);
    const reported = new Set<LaneProcessFailure>();
    const ledger = openBrowserLedger({
      root: ledgers.root,
      sweep: ledgers.sweep,
      processes: deps.processes,
      launches,
      onError: (failure, error) => {
        if (reported.has(failure)) return;
        reported.add(failure);
        logger.warn(
          { sessionId: session.sessionId, failure, err: message(error) },
          "could not watch the lane browser's processes",
        );
      },
    });
    let proxy: LaneProxy | null = null;
    const made: { driver: LaneDriver | null } = { driver: null };
    let revoked = false;
    // A signed-in browser whose app stopped or changed hands is closed, and its session with it: the
    // next call launches afresh, where the sign-in's own proof decides.
    const onLost = (): void => {
      if (revoked) return;
      revoked = true;
      entry.carry.push(APP_LOST);
      // End active upstream requests and CONNECT tunnels immediately. Waiting behind the browser call would leave a signed-in
      // channel open after the publisher proof that authorized it was lost.
      proxy?.revoke();
      void enqueue(entry, async () => {
        if (entry.running?.proxy === proxy)
          await shutBrowser(entry, session.sessionId, "the copy's app is no longer held");
      });
    };
    // An action on an already loaded page need not make a single proxy request.
    const check = async (): Promise<void> => {
      if (!revoked && signedIn.held !== undefined && !(await signedIn.held().catch(() => false)))
        onLost();
      if (revoked) throw new LaneBrowserError(APP_NOT_HELD_PROBLEM);
    };
    const beforeSeed = async (): Promise<void> => {
      await check();
      if (signal.aborted || isClosed() || isEnded(entry))
        throw new LaneBrowserError('the session ended');
    };
    try {
      proxy = await startLaneProxy(ownerFor(session, ledgers.root, signedIn.pin, onLost), logger);
      const env: Record<string, string> = {};
      for (const name of ['HOME', 'TMPDIR']) {
        const value = process.env[name];
        if (value !== undefined && value !== '') env[name] = value;
      }
      const options = launchOptions(exe, proxy.port, artifactsDir, env);
      await launches.one(async () => {
        await ledger.mark();
        // Filesystem setup and another browser's launch can outlast this app or the session.
        await beforeSeed();
        made.driver = await deps.launch(
          options,
          deps.clock,
          signedIn.state,
          signedIn.pin,
          beforeSeed,
        );
        await ledger.track(exe);
        await beforeSeed();
      });
    } catch (error) {
      try {
        await made.driver?.close();
      } catch {
        // The ledger stops what is left.
      }
      await ledger.end();
      await proxy?.close();
      logger.warn(
        { sessionId: session.sessionId, err: message(error) },
        'the lane browser did not launch',
      );
      throw new LaneBrowserError(`the browser could not start: ${message(error)}`);
    }
    if (made.driver === null) {
      throw new LaneBrowserError('the browser could not start');
    }
    if (signedIn.note !== null) entry.carry.push(signedIn.note);
    logger.info({ sessionId: session.sessionId }, 'launched the lane browser');
    return { driver: made.driver, proxy, ledger, check, revoked: () => revoked };
  }

  function armIdle(entry: Entry, sessionId: SessionId): void {
    entry.idle?.cancel();
    entry.idle = deps.clock.setTimeout(() => {
      entry.idle = null;
      void enqueue(entry, async () => {
        if (entry.running === null) return;
        entry.carry.push(IDLE_CLOSED);
        await shutBrowser(entry, sessionId, 'idle');
      });
    }, BROWSER_IDLE_MS);
  }

  async function work<T>(
    entry: Entry,
    session: LaneBrowserSession,
    call: AbortSignal,
    msLeft: () => number,
    fn: (driver: LaneDriver, proxy: LaneProxy, notes: string[]) => Promise<T>,
  ): Promise<T> {
    const sessionId = session.sessionId;
    const stopped = () => call.aborted;
    if (stopped()) throw new LaneBrowserError('timed out');
    if (isClosed() || isEnded(entry)) throw new LaneBrowserError('the session ended');
    entry.idle?.cancel();
    entry.idle = null;
    const notes: string[] = [];
    try {
      if (entry.running?.revoked())
        await shutBrowser(entry, sessionId, "the copy's app is no longer held");
      if (entry.running !== null && !entry.running.driver.isConnected()) {
        entry.carry.push(STOPPED);
        await shutBrowser(entry, sessionId, 'the browser stopped');
      }
      if (entry.running === null) {
        entry.running = await launchBrowser(entry, session, call);
        if (!entry.launchedBefore) {
          entry.launchedBefore = true;
          notes.push(FRESH_BROWSER);
        }
      }
      notes.push(...entry.carry);
      entry.carry = [];
      // A session that ended while the browser launched finds it closed by the shut queued behind.
      if (isEnded(entry)) throw new LaneBrowserError('the session ended');
      const running = entry.running;
      try {
        await running.check();
        if (stopped() || isEnded(entry)) throw new LaneBrowserError('the session ended');
        const answer = await fn(boundTo(running.driver, call, msLeft), running.proxy, notes);
        await running.check();
        if (stopped() || isEnded(entry)) throw new LaneBrowserError('the session ended');
        return answer;
      } catch (error) {
        if (error instanceof BrowserStuckError) {
          entry.carry.push(RESTARTED);
          await shutBrowser(entry, sessionId, 'a stuck page');
        }
        throw error;
      }
    } finally {
      if (entry.running !== null && !isClosed() && !isEnded(entry)) armIdle(entry, sessionId);
    }
  }

  function asLaneError(error: unknown): LaneBrowserError {
    if (error instanceof LaneBrowserError) return error;
    if (error instanceof DeadlineError) return new LaneBrowserError('timed out');
    return new LaneBrowserError(message(error));
  }

  return {
    async use(session, signal, fn) {
      const sessionId = session.sessionId;
      if (closed) throw new LaneBrowserError('the browser is shut down');
      if (ended.has(sessionId)) throw new LaneBrowserError('the session ended');
      if (deps.ledgers === null) throw new LaneBrowserError(NO_LEDGER_PROBLEM);
      let entry = entries.get(sessionId);
      if (entry === undefined) {
        entry = {
          queue: Promise.resolve(),
          running: null,
          idle: null,
          end: new AbortController(),
          launchedBefore: false,
          carry: [],
          signingIn: null,
        };
        entries.set(sessionId, entry);
      }
      const own = entry;
      own.idle?.cancel();
      own.idle = null;
      const call = new AbortController();
      const joined = AbortSignal.any([signal, own.end.signal]);
      let settled = false;
      const isSettled = (): boolean => settled;
      // The session's end stops the call in flight as its own deadline does, so the end never waits on it.
      // Counted from arrival, as the deadline below is: a wait in the queue spends it too.
      const due = deps.clock.now().getTime() + CALL_DEADLINE_MS;
      const msLeft = (): number => due - deps.clock.now().getTime();
      const job = enqueue(own, () =>
        work(own, session, AbortSignal.any([call.signal, own.end.signal]), msLeft, fn),
      );
      const done = (): void => {
        settled = true;
      };
      job.then(done, done);
      try {
        return await withDeadline(
          deps.clock,
          CALL_DEADLINE_MS,
          () => job,
          () => {
            call.abort(new LaneBrowserError('timed out'));
          },
          joined,
        );
      } catch (error) {
        // A call that won't stop (its page would not close) closes the browser out from under it.
        if (!isSettled()) {
          deps.clock.setTimeout(() => {
            if (isSettled()) return;
            own.carry.push(RESTARTED);
            shutBrowser(own, sessionId, 'a call that would not stop').catch((error: unknown) => {
              logger.warn(
                { sessionId, err: message(error) },
                'a stuck lane browser was not stopped',
              );
            });
          }, BROWSER_CLOSE_MS);
        }
        throw asLaneError(error);
      }
    },
    async end(sessionId) {
      ended.add(sessionId);
      const entry = entries.get(sessionId);
      if (entry === undefined) return;
      entry.end.abort(new LaneBrowserError('the session ended'));
      await enqueue(entry, async () => {
        await shutEntry(entry, sessionId, 'the session ended');
        entries.delete(sessionId);
      });
    },
    async close() {
      closed = true;
      await Promise.all(
        [...entries].map(async ([sessionId, entry]) => {
          entry.end.abort(new LaneBrowserError('the browser is shut down'));
          await enqueue(entry, async () => {
            await shutEntry(entry, sessionId, 'the daemon stopped');
            entries.delete(sessionId);
          });
        }),
      );
    },
  };
}
