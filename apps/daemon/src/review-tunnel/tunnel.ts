import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { chmod, mkdir, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ReviewTunnelState } from '@10db/contracts';
import { z } from 'zod';
import {
  downloadFile,
  ensurePinned,
  extractWithTar,
  REVIEW_DOOR_KEY_ACCOUNT,
  REVIEW_TUNNEL_TOKEN_ACCOUNT,
  type Keychain,
} from '../environment';
import type { Logger } from '../log';
import { rateLimitedWarn, readCappedLines, type DoorHost, type DoorLink } from '../review-door';
import { processAlive, sameStart, systemProcessTable } from '../sandbox';
import { CLOUDFLARED_PIN } from './cloudflared-pin';
import { dnsLookup, resolveEdge, type EdgeLookup } from './edge';
import { cloudflaredProfile } from './profile';

export type TunnelLaunch = (run: {
  executable: string;
  args: readonly string[];
  env: Readonly<Record<string, string>>;
  profile: string;
}) => ChildProcess;

export interface Tunnel {
  /** Runs the door and `cloudflared` while at least one hold is out; the returned function lets go. */
  hold(): () => void;
  status(): { state: ReviewTunnelState; refusal: string | null };
  /** Fetches and checks the pinned copy without starting it; Connect calls it. */
  prepare(): Promise<void>;
  /** Where the table's links come from. `doorStarted` is true for the first table of a door's run. */
  serve(links: (doorStarted: boolean) => readonly DoorLink[]): void;
  /** Writes the table from the source now. Resolves once the door reports it; at once when no door runs. */
  refresh(): Promise<void>;
  /** `cloudflared` reached Running. */
  onRunning(listener: () => void): () => void;
  /** Resolves once no hold is out and the door and `cloudflared` have stopped. Closes nothing. */
  idle(): Promise<void>;
  stop(): Promise<void>;
}

/** The road could not be started: a secret is missing, or a process would not start. */
export class TunnelError extends Error {
  override readonly name = 'TunnelError';
}

const SANDBOX_EXEC = '/usr/bin/sandbox-exec';
const PATH = '/usr/bin:/bin:/usr/sbin:/sbin';
const FIRST_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 60_000;
const KILL_AFTER_MS = 3_000;
const POLL_MS = 50;
const EDGE_PORT = 7844;
/** The longest line read from `cloudflared`'s output; a longer one is dropped unread. */
const MAX_LINE_BYTES = 4096;

/** `cloudflared` as started: its pid, which leads its own process group, and `ps`'s start time for it. */
const LedgerRecord = z.strictObject({
  pid: z.number().int().min(2),
  startedAt: z.string().min(1),
});

interface Running {
  readonly child: ChildProcess;
  readonly startedAt: number;
  exited: boolean;
  stopping: boolean;
}

/** An error's code for a refusal: a system error's (`ENOENT`), else its class's name. */
function codeOf(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown';
  const code = 'code' in error ? error.code : undefined;
  return typeof code === 'string' && /^[A-Z0-9_]{1,32}$/.test(code) ? code : error.name;
}

/**
 * The words a refusal shows, served to paired devices: a `TunnelError`'s own, which name no path;
 * anything else (a system error, the door host's, the pinned install's) a fixed phrase and a code.
 */
function refusalOf(error: unknown, phrase: string): string {
  return error instanceof TunnelError ? error.message : `${phrase} (${codeOf(error)})`;
}

/** A door that started but did not serve its first table; its start is tried again after a backoff. */
class DoorTableError extends Error {
  override readonly name = 'DoorTableError';
}

/** `/usr/bin/sandbox-exec` with the profile, written beside the tunnel's other files, in its own group. */
function sandboxLaunch(profileFile: string): TunnelLaunch {
  return ({ executable, args, env, profile }) => {
    writeFileSync(profileFile, profile, { mode: 0o600 });
    return spawn(SANDBOX_EXEC, ['-f', profileFile, executable, ...args], {
      cwd: '/',
      env: { ...env },
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  };
}

/** Signals the process's group, or the process alone when it leads none. */
function signal(pid: number, name: NodeJS.Signals): void {
  try {
    process.kill(-pid, name);
  } catch {
    try {
      process.kill(pid, name);
    } catch {
      // It is gone.
    }
  }
}

/** Resolves true once the child has exited, false after `ms`. */
function exitWithin(run: Running, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    if (run.exited) {
      resolve(true);
      return;
    }
    const timer = setTimeout(() => {
      resolve(false);
    }, ms);
    run.child.once('exit', () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

/**
 * Supervises the road: the door, then `cloudflared` under its Seatbelt profile, while held. Its
 * files live in `<dataDir>/review-tunnel`: the profile, the token while `cloudflared` runs (0600),
 * the pid record and an empty HOME. At construction it ends a `cloudflared` a dead daemon left and
 * removes its token file; every hold waits behind that.
 * @public
 */
export function createTunnel(deps: {
  dataDir: string;
  keychain: Keychain;
  door: DoorHost;
  logger: Logger;
  launch?: TunnelLaunch;
  ensure?: (options?: { replaceRefused?: boolean }) => Promise<string>;
  lookup?: EdgeLookup;
}): Tunnel {
  const dir = join(deps.dataDir, 'review-tunnel');
  const home = join(dir, 'home');
  const tokenFile = join(dir, 'token');
  const ledger = join(dir, 'cloudflared.json');
  const launch = deps.launch ?? sandboxLaunch(join(dir, 'cloudflared.sb'));
  const ensure =
    deps.ensure ??
    ((options) =>
      ensurePinned(
        deps.dataDir,
        CLOUDFLARED_PIN,
        { download: downloadFile, extract: extractWithTar },
        options,
      ));
  // One at a time: Connect's `replaceRefused` would otherwise remove a copy a hold is installing.
  let ensuring: Promise<unknown> = Promise.resolve();
  const ensureOne = (options?: { replaceRefused?: boolean }): Promise<string> => {
    const run = ensuring.then(() => ensure(options));
    ensuring = run.catch(() => undefined);
    return run;
  };
  const lookup = deps.lookup ?? dnsLookup;
  const log = deps.logger;
  const warnSays = rateLimitedWarn(log, 'cloudflared says');

  let holds = 0;
  let state: ReviewTunnelState = ReviewTunnelState.Stopped;
  let refusal: string | null = null;
  /** Bumped when the road is let go of, so work begun before it changes nothing after. */
  let epoch = 0;
  /** A start failed: nothing is tried again until the next hold. */
  let halted = false;
  let closed = false;
  let doorUp = false;
  let doorStartedAt = 0;
  let exe: string | null = null;
  let fetching = false;
  let running: Running | null = null;
  let timer: NodeJS.Timeout | null = null;
  let backoffMs = FIRST_BACKOFF_MS;
  /** The only table version counter: every table the door is given is written here. */
  let tableVersion = 0;
  let source: ((doorStarted: boolean) => readonly DoorLink[]) | null = null;
  const runningListeners = new Set<() => void>();
  let idleWaiters: (() => void)[] = [];
  // One step at a time, so the door is never started and stopped at once.
  let chain: Promise<void> = clearLeftovers();

  function schedule(): void {
    chain = chain.then(step).catch((error: unknown) => {
      log.warn({ err: error }, 'the review tunnel stumbled');
    });
  }

  async function writeLedger(record: z.infer<typeof LedgerRecord>): Promise<void> {
    const next = `${ledger}.${randomBytes(6).toString('hex')}.tmp`;
    try {
      await writeFile(next, JSON.stringify(record), { mode: 0o600 });
      await rename(next, ledger);
    } catch (error) {
      // The first error is the one to report.
      await rm(next, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  /** Removes the token file and any token a write left half done. */
  async function removeTokens(): Promise<void> {
    await rm(tokenFile, { force: true });
    const names = await readdir(dir).catch((): string[] => []);
    await Promise.all(
      names
        .filter((name) => name.startsWith('token.') && name.endsWith('.tmp'))
        .map((name) => rm(join(dir, name), { force: true })),
    );
  }

  /** Ends the `cloudflared` a ledger names while it is still the one started, and removes its token. */
  async function clearLeftovers(): Promise<void> {
    try {
      await removeTokens();
      let text: string;
      try {
        text = await readFile(ledger, 'utf8');
      } catch {
        return;
      }
      let record: z.infer<typeof LedgerRecord> | null = null;
      try {
        record = LedgerRecord.parse(JSON.parse(text));
      } catch {
        // An unreadable record names nothing to end.
      }
      if (record !== null) {
        const { pid, startedAt } = record;
        const row = (await systemProcessTable()).find((r) => r.pid === pid);
        // Another start time is another process that took the pid.
        if (row !== undefined && sameStart(startedAt, row.startedAt)) {
          log.warn({ pid }, 'ending a cloudflared left by an earlier start');
          signal(pid, 'SIGTERM');
          const deadline = Date.now() + KILL_AFTER_MS;
          while (processAlive(pid) && Date.now() < deadline)
            await new Promise((resolve) => setTimeout(resolve, POLL_MS));
          if (processAlive(pid)) signal(pid, 'SIGKILL');
        }
      }
      await rm(ledger, { force: true });
    } catch (error) {
      log.warn({ err: error }, 'what an earlier review tunnel left was not cleared');
    }
  }

  /** Read through calls: these change across a step's awaits, where TypeScript keeps a narrowing. */
  const doorRuns = (): boolean => doorUp;
  const stillHeld = (): boolean => holds > 0 && !closed;

  /** One backoff at a time: a second cause while one waits joins it. */
  function startBackoff(): void {
    if (timer !== null) return;
    state = ReviewTunnelState.Backoff;
    const wait = backoffMs;
    backoffMs = Math.min(backoffMs * 2, MAX_BACKOFF_MS);
    timer = setTimeout(() => {
      timer = null;
      schedule();
    }, wait);
    timer.unref();
  }

  function watch(run: Running): void {
    const { child } = run;
    for (const stream of [child.stdout, child.stderr]) {
      if (stream === null) continue;
      // cloudflared logs to stderr; its lines name the tunnel, never its token.
      readCappedLines(
        stream,
        MAX_LINE_BYTES,
        (line) => {
          if (line.includes(' ERR ')) warnSays({ line: line.slice(0, 500) });
          else log.debug({ line: line.slice(0, 500) }, 'cloudflared says');
        },
        () => {
          warnSays({ line: '(a line too long to read)' });
        },
      );
    }
    child.once('exit', (code, sig) => {
      run.exited = true;
      if (running !== run) return;
      running = null;
      void rm(tokenFile, { force: true }).then(() => rm(ledger, { force: true }));
      if (holds === 0 || closed) return;
      // Ended by a let-go that a new hold followed: the step that saw it running starts it again.
      if (run.stopping) {
        schedule();
        return;
      }
      log.warn({ code, signal: sig }, 'cloudflared exited');
      if (Date.now() - run.startedAt >= MAX_BACKOFF_MS) backoffMs = FIRST_BACKOFF_MS;
      startBackoff();
    });
  }

  async function stopCloudflared(): Promise<void> {
    const run = running;
    if (run === null) return;
    running = null;
    run.stopping = true;
    const { pid } = run.child;
    if (pid !== undefined && !run.exited) {
      signal(pid, 'SIGTERM');
      if (!(await exitWithin(run, KILL_AFTER_MS))) {
        signal(pid, 'SIGKILL');
        await exitWithin(run, KILL_AFTER_MS);
      }
    }
    await rm(tokenFile, { force: true });
    await rm(ledger, { force: true });
  }

  /** Ends both processes; the state is the caller's. */
  async function stopRoad(): Promise<void> {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    await stopCloudflared();
    // A start that failed part-way may have written the token without a process to remove it.
    await removeTokens();
    if (doorUp) {
      doorUp = false;
      await deps.door.stop().catch((error: unknown) => {
        log.warn({ err: error }, 'the review door did not stop cleanly');
      });
    }
    exe = null;
  }

  async function startDoor(): Promise<void> {
    const key = await deps.keychain.readAsync(REVIEW_DOOR_KEY_ACCOUNT);
    if (key === null)
      throw new TunnelError(
        'This Mac has no review door key; connect it to a review router again.',
      );
    await deps.door.start(Buffer.from(key, 'base64'));
    doorUp = true;
    doorStartedAt = Date.now();
    // Every start writes the links from the source, so a restarted door serves what the last one did.
    try {
      const links = [...(source?.(true) ?? [])];
      tableVersion += 1;
      await deps.door.setTable({ v: 1, version: tableVersion, links });
    } catch (error) {
      log.warn({ err: error }, 'the review door did not serve its first table');
      throw new DoorTableError('the review door did not serve its first table');
    }
  }

  /** Stops a door whose table can't be trusted; `stop` fires no `onExit`, so it is set down here. */
  async function setDoorDown(): Promise<void> {
    if (!doorUp) return;
    doorUp = false;
    await deps.door.stop().catch((error: unknown) => {
      log.warn({ err: error }, 'the review door did not stop cleanly');
    });
  }

  /** The table from the source, on the chain; a table the door didn't take restarts it. */
  async function refreshTable(): Promise<void> {
    if (!doorRuns() || closed) return;
    try {
      const links = [...(source?.(false) ?? [])];
      tableVersion += 1;
      await deps.door.setTable({ v: 1, version: tableVersion, links });
    } catch (error) {
      // A door that went away is written the links at its next start.
      if (!doorRuns()) return;
      // Unread links or a table the door kept fail closed: the door stops, so no stale link is served,
      // and its restart writes the source.
      log.warn({ err: error }, 'the review door was not given its table; restarting it');
      await setDoorDown();
      await step();
    }
  }

  async function startCloudflared(executable: string, mine: number): Promise<void> {
    const [first, second] = await resolveEdge(lookup);
    const token = await deps.keychain.readAsync(REVIEW_TUNNEL_TOKEN_ACCOUNT);
    if (token === null)
      throw new TunnelError('This Mac has no tunnel token; connect it to a review router again.');
    if (mine !== epoch) return;
    await mkdir(home, { recursive: true, mode: 0o700 });
    await chmod(dir, 0o700);
    // Seatbelt matches the path a link resolves to, so the profile names real paths only.
    const [realDir, doorSocket, realExecutable] = await Promise.all([
      realpath(dir),
      realpath(deps.door.socketPath),
      realpath(executable),
    ]);
    if (!doorUp) throw new TunnelError('the review door went away while cloudflared started');
    const realToken = join(realDir, 'token');
    // Built before the token is written: a path the profile refuses leaves nothing on disk.
    const profile = cloudflaredProfile({
      doorSocket,
      executable: realExecutable,
      tokenFile: realToken,
    });
    const next = `${tokenFile}.${randomBytes(6).toString('hex')}.tmp`;
    try {
      await writeFile(next, token, { mode: 0o600 });
      await rename(next, tokenFile);
    } catch (error) {
      await removeTokens();
      throw error;
    }
    if (mine !== epoch) {
      await removeTokens();
      return;
    }
    let child: ChildProcess;
    try {
      child = launch({
        executable: realExecutable,
        args: [
          'tunnel',
          '--no-autoupdate',
          '--metrics',
          '127.0.0.1:0',
          '--edge-ip-version',
          '4',
          '--edge',
          `${first}:${String(EDGE_PORT)}`,
          '--edge',
          `${second}:${String(EDGE_PORT)}`,
          '--protocol',
          'http2',
          'run',
          '--token-file',
          realToken,
        ],
        env: { HOME: home, PATH },
        profile,
      });
    } catch (error) {
      await removeTokens();
      throw new TunnelError(`cloudflared did not start (${codeOf(error)})`);
    }
    const run: Running = { child, startedAt: Date.now(), exited: false, stopping: false };
    running = run;
    watch(run);
    try {
      await new Promise<void>((resolve, reject) => {
        child.once('spawn', resolve);
        child.once('error', reject);
      });
    } catch (error) {
      if (running === run) running = null;
      await removeTokens();
      throw new TunnelError(`cloudflared did not start (${codeOf(error)})`);
    }
    const { pid } = child;
    const row =
      pid === undefined ? undefined : (await systemProcessTable()).find((r) => r.pid === pid);
    if (row !== undefined && running === run && !run.exited)
      await writeLedger({ pid: row.pid, startedAt: row.startedAt });
    if (mine === epoch && running === run && !run.stopping && doorRuns()) {
      state = ReviewTunnelState.Running;
      for (const listener of runningListeners) {
        try {
          listener();
        } catch (error) {
          log.warn({ err: error }, 'a review road listener failed');
        }
      }
    }
  }

  function fetchPinned(mine: number): void {
    state = ReviewTunnelState.Fetching;
    if (fetching) return;
    fetching = true;
    // Not on the chain: a let-go while it runs stops the door at once, and the copy is kept.
    ensureOne()
      .then(
        (path) => {
          if (mine === epoch) exe = path;
        },
        (error: unknown) => {
          if (mine !== epoch) return;
          state = ReviewTunnelState.Refused;
          refusal = refusalOf(error, 'the pinned cloudflared was refused');
          log.warn({ err: error }, 'the pinned cloudflared was refused');
        },
      )
      .finally(() => {
        fetching = false;
        schedule();
      });
  }

  function halt(error: unknown): void {
    halted = true;
    state = ReviewTunnelState.Stopped;
    refusal = refusalOf(error, 'the review road did not start');
    log.warn({ err: error }, 'the review road did not start');
  }

  async function step(): Promise<void> {
    if (holds === 0 || closed || halted || state === ReviewTunnelState.Refused) {
      await stopRoad();
      if (holds === 0) {
        const waiters = idleWaiters;
        idleWaiters = [];
        for (const resolve of waiters) resolve();
      }
      return;
    }
    if (timer !== null) return;
    const mine = epoch;
    if (!doorUp) {
      // A door that went away takes cloudflared with it: it is started again after the door.
      await stopCloudflared();
      state = ReviewTunnelState.Starting;
      try {
        await startDoor();
      } catch (error) {
        // A door that started but served no table is tried again: the road's links stay held.
        if (error instanceof DoorTableError) {
          await setDoorDown();
          if (mine === epoch && stillHeld()) startBackoff();
          return;
        }
        if (mine === epoch) halt(error);
        schedule();
        return;
      }
      if (mine !== epoch) return;
    }
    if (running !== null) return;
    if (exe === null) {
      fetchPinned(mine);
      return;
    }
    state = ReviewTunnelState.Starting;
    try {
      await startCloudflared(exe, mine);
    } catch (error) {
      // A door that went away meanwhile (its socket gone) is no halt: its backoff restarts both.
      if (!doorUp) return;
      if (mine === epoch) halt(error);
      schedule();
    }
  }

  deps.door.onExit(() => {
    if (!doorUp) return;
    doorUp = false;
    if (holds === 0 || closed) return;
    log.warn({}, 'the review door went away; restarting it, then cloudflared');
    if (running !== null) {
      running.stopping = true;
      const { pid } = running.child;
      if (pid !== undefined) signal(pid, 'SIGTERM');
    }
    // A door that stayed up starts the backoff over, so occasional exits don't ratchet it up.
    if (Date.now() - doorStartedAt >= MAX_BACKOFF_MS) backoffMs = FIRST_BACKOFF_MS;
    startBackoff();
  });

  function release(): void {
    holds -= 1;
    if (holds > 0) return;
    epoch += 1;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (running !== null) {
      running.stopping = true;
      const { pid } = running.child;
      if (pid !== undefined) signal(pid, 'SIGTERM');
    }
    if (state !== ReviewTunnelState.Refused) state = ReviewTunnelState.Stopped;
    schedule();
  }

  return {
    hold() {
      let held = !closed;
      if (held) {
        holds += 1;
        // The first hold starts the road; any hold retries one that halted or was refused.
        const retry = halted || state === ReviewTunnelState.Refused;
        if (holds === 1 || retry) {
          if (holds === 1) backoffMs = FIRST_BACKOFF_MS;
          halted = false;
          refusal = null;
          if (state === ReviewTunnelState.Refused) state = ReviewTunnelState.Stopped;
          schedule();
        }
      }
      return () => {
        if (!held) return;
        held = false;
        release();
      };
    },
    status() {
      return { state, refusal };
    },
    async prepare() {
      try {
        // Connect replaces a copy that fails its check; a hold only refuses it.
        await ensureOne({ replaceRefused: true });
      } catch (error) {
        if (holds === 0 || state === ReviewTunnelState.Refused) {
          state = ReviewTunnelState.Refused;
          refusal = refusalOf(error, 'the pinned cloudflared was refused');
        }
        throw error;
      }
      // A road that halted or was refused is tried again, at once when it is held.
      if (halted || state === ReviewTunnelState.Refused) {
        halted = false;
        refusal = null;
        state = ReviewTunnelState.Stopped;
        if (holds > 0 && !closed) schedule();
      }
    },
    serve(links) {
      source = links;
    },
    refresh() {
      const run = chain.then(refreshTable);
      chain = run.catch((error: unknown) => {
        log.warn({ err: error }, "the review door's table was not refreshed");
      });
      return chain;
    },
    onRunning(listener) {
      runningListeners.add(listener);
      return () => runningListeners.delete(listener);
    },
    idle() {
      return new Promise((resolve) => {
        idleWaiters.push(resolve);
        if (holds === 0) schedule();
      });
    },
    async stop() {
      closed = true;
      holds = 0;
      epoch += 1;
      if (state !== ReviewTunnelState.Refused) state = ReviewTunnelState.Stopped;
      schedule();
      await chain;
    },
  };
}
