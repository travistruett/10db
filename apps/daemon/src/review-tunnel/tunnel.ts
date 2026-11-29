import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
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
import type { DoorHost } from '../review-door';
import { systemProcessTable } from '../sandbox';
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

const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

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

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'EPERM';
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
  ensure?: () => Promise<string>;
  lookup?: EdgeLookup;
}): Tunnel {
  const dir = join(deps.dataDir, 'review-tunnel');
  const home = join(dir, 'home');
  const tokenFile = join(dir, 'token');
  const ledger = join(dir, 'cloudflared.json');
  const launch = deps.launch ?? sandboxLaunch(join(dir, 'cloudflared.sb'));
  const ensure =
    deps.ensure ??
    (() =>
      ensurePinned(deps.dataDir, CLOUDFLARED_PIN, {
        download: downloadFile,
        extract: extractWithTar,
      }));
  const lookup = deps.lookup ?? dnsLookup;
  const log = deps.logger;

  let holds = 0;
  let state: ReviewTunnelState = ReviewTunnelState.Stopped;
  let refusal: string | null = null;
  /** Bumped when the road is let go of, so work begun before it changes nothing after. */
  let epoch = 0;
  /** A start failed: nothing is tried again until the next hold. */
  let halted = false;
  let closed = false;
  let doorUp = false;
  let exe: string | null = null;
  let fetching = false;
  let running: Running | null = null;
  let timer: NodeJS.Timeout | null = null;
  let backoffMs = FIRST_BACKOFF_MS;
  let tableVersion = 0;
  // One step at a time, so the door is never started and stopped at once.
  let chain: Promise<void> = clearLeftovers();

  function schedule(): void {
    chain = chain.then(step).catch((error: unknown) => {
      log.warn({ err: error }, 'the review tunnel stumbled');
    });
  }

  async function writeLedger(record: z.infer<typeof LedgerRecord>): Promise<void> {
    const next = `${ledger}.${randomBytes(6).toString('hex')}.tmp`;
    await writeFile(next, JSON.stringify(record), { mode: 0o600 });
    await rename(next, ledger);
  }

  /** Ends the `cloudflared` a ledger names while it is still the one started, and removes its token. */
  async function clearLeftovers(): Promise<void> {
    try {
      await rm(tokenFile, { force: true });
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
        if (row?.startedAt === startedAt) {
          log.warn({ pid }, 'ending a cloudflared left by an earlier start');
          signal(pid, 'SIGTERM');
          const deadline = Date.now() + KILL_AFTER_MS;
          while (alive(pid) && Date.now() < deadline)
            await new Promise((resolve) => setTimeout(resolve, POLL_MS));
          if (alive(pid)) signal(pid, 'SIGKILL');
        }
      }
      await rm(ledger, { force: true });
    } catch (error) {
      log.warn({ err: error }, 'what an earlier review tunnel left was not cleared');
    }
  }

  function startBackoff(): void {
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
      createInterface({ input: stream }).on('line', (line) => {
        if (line.includes(' ERR ')) log.warn({ line: line.slice(0, 500) }, 'cloudflared says');
        else log.debug({ line: line.slice(0, 500) }, 'cloudflared says');
      });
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
    tableVersion += 1;
    await deps.door.setTable({ v: 1, version: tableVersion, links: [] });
  }

  async function startCloudflared(executable: string, mine: number): Promise<void> {
    const [first, second] = await resolveEdge(lookup);
    const token = await deps.keychain.readAsync(REVIEW_TUNNEL_TOKEN_ACCOUNT);
    if (token === null)
      throw new TunnelError('This Mac has no tunnel token; connect it to a review router again.');
    if (mine !== epoch) return;
    await mkdir(home, { recursive: true, mode: 0o700 });
    await chmod(dir, 0o700);
    const next = `${tokenFile}.${randomBytes(6).toString('hex')}.tmp`;
    await writeFile(next, token, { mode: 0o600 });
    await rename(next, tokenFile);
    if (mine !== epoch) {
      await rm(tokenFile, { force: true });
      return;
    }
    const child = launch({
      executable,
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
        tokenFile,
      ],
      env: { HOME: home, PATH },
      profile: cloudflaredProfile({
        doorSocket: deps.door.socketPath,
        executable,
        tokenFile,
      }),
    });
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
      await rm(tokenFile, { force: true });
      throw new TunnelError(`cloudflared did not start: ${words(error)}`);
    }
    const { pid } = child;
    const row =
      pid === undefined ? undefined : (await systemProcessTable()).find((r) => r.pid === pid);
    if (row !== undefined && running === run && !run.exited)
      await writeLedger({ pid: row.pid, startedAt: row.startedAt });
    if (mine === epoch && running === run && !run.stopping) state = ReviewTunnelState.Running;
  }

  function fetchPinned(mine: number): void {
    state = ReviewTunnelState.Fetching;
    if (fetching) return;
    fetching = true;
    // Not on the chain: a let-go while it runs stops the door at once, and the copy is kept.
    ensure()
      .then(
        (path) => {
          if (mine === epoch) exe = path;
        },
        (error: unknown) => {
          if (mine !== epoch) return;
          state = ReviewTunnelState.Refused;
          refusal = words(error);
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
    refusal = words(error);
    log.warn({ err: error }, 'the review road did not start');
  }

  async function step(): Promise<void> {
    if (holds === 0 || closed || halted || state === ReviewTunnelState.Refused) {
      await stopRoad();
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
    if (timer === null) startBackoff();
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
        if (holds === 1) {
          halted = false;
          refusal = null;
          backoffMs = FIRST_BACKOFF_MS;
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
        await ensure();
      } catch (error) {
        if (holds === 0) {
          state = ReviewTunnelState.Refused;
          refusal = words(error);
        }
        throw error;
      }
      if (holds === 0 && state === ReviewTunnelState.Refused) {
        state = ReviewTunnelState.Stopped;
        refusal = null;
      }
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
