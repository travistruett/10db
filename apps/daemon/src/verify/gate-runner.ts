import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { CopyId, PermissionRuleDto, ProjectDto } from '@10db/contracts';
import type { Logger } from '../log';
import { atPriority } from '../priority';
import { BlockedRun, blockedHostsNote, createBlockedHostFilter } from './blocked-hosts';
import { createSecretScrubber } from './secret-scrub';
import {
  DOCKER_REFUSAL,
  noCopyName,
  SandboxProfileError,
  SandboxTempDirError,
  withRunTarget,
  type CopyNameOf,
  type CoreBudget,
  type GateContainerWork,
  type GateRun,
  type GateSandbox,
} from '../sandbox';
import { killGroup } from '../kill-group';

export interface GateResult {
  readonly exitCode: number;
  readonly durationMs: number;
  readonly tail: string;
  readonly logPath: string;
  readonly timedOut: boolean;
  readonly aborted: boolean;
  /**
   * The hosts the sandbox refused a failed gate, lower case, each once. Empty for a gate that passed,
   * was stopped, or ran with no sandbox; when it is not, the tail ends saying the gate (or, for a
   * package install, the install) was blocked. A request with `reportEveryBlockedHost` gets them for a
   * run that exited 0 or ran out of time too, and all of them.
   */
  readonly blockedHosts: readonly string[];
  /**
   * True when the gate ran `docker` and the sandbox refused it (the project's Docker switch was off);
   * the tail then ends with the refusal. Absent means false.
   */
  readonly dockerRefused?: boolean;
  /**
   * Present only for a run that asked `keepProcesses` and exited 0 or came up while it ran (`cameUp`): what
   * it left running is still up, in the sandbox it started in, and this removes that sandbox's temp dir. The
   * caller calls it once it has ended the processes (it tracked them through `onSpawn`).
   */
  readonly release?: () => Promise<void>;
  /** True for a kept run whose command had not exited: `cameUp` ended the run, and `exitCode` is 0. */
  readonly stillRunning?: true;
  /**
   * Present only for a kept run (see `release`) with `reportEveryBlockedHost`: the hosts the sandbox has
   * refused it and what it left running so far, lower case, each once. `blockedHosts` is what was refused
   * by the time the command returned; what the app's own processes are refused afterwards shows only here.
   */
  readonly blockedHostsNow?: () => readonly string[];
}

/** A gate's command while it runs. */
export interface RunningCommand {
  /** The process-group leader. */
  readonly pid: number;
  /** True when `pid` is the sandbox's host, whose child is the command's shell; else it is that shell. */
  readonly inSandbox: boolean;
  /** Aborted once the command has exited or is being ended, when what it runs can no longer come up. */
  readonly over: AbortSignal;
}

export interface GateRequest {
  /**
   * `id` is given by a project's own gates (a task's and a batch's), which lets 10db turn Docker on for
   * the project when the gate needs it; an install or a generator names no project.
   */
  readonly project: Pick<ProjectDto, 'repoPath' | 'sandboxLoopback'> &
    Partial<Pick<ProjectDto, 'id' | 'sandboxDocker'>>;
  readonly command: string;
  readonly logPath: string;
  /**
   * How long the command may run. A function is asked once, when the gate may start (after its slot
   * and `beforeStart`), so a deadline read from earlier runs counts those that ended while it waited.
   */
  readonly timeoutMs: number | (() => number);
  /**
   * `limitGates` calls it with the result of a gate that ran, before it frees the gate's slot. A
   * caller records there what the next gate's `timeoutMs` must see (a run that timed out), since
   * the caller's own code after `run` returns comes after the next gate has been started. A throw is
   * logged and does not change the result.
   */
  readonly onFinished?: (result: GateResult) => void | Promise<void>;
  /** The project env; under the sandbox only its allowlisted names reach the command. */
  readonly env: Readonly<Record<string, string>>;
  /** The project's stored rules: the hosts and read paths the sandbox opens, as for its lanes. */
  readonly rules: readonly Pick<PermissionRuleDto, 'toolName' | 'pattern'>[];
  /** Every registered checkout, whose git state the gate can't write. */
  readonly checkouts: readonly string[];
  /** Aborting kills the whole process group (stop and cancel use this). */
  readonly signal?: AbortSignal;
  /** Receives the process-group leader's pid as soon as it exists. */
  readonly onSpawn?: (pid: number) => void;
  /**
   * True for a command that starts something and returns (a copy's started app): when it exits 0, the
   * processes it left in its group stay up, under the sandbox they started in, and the caller owns them
   * (`GateResult.release`; it tracks the group through `onSpawn`). A timeout, a stop or a failing exit
   * still ends the whole group. No other gate keeps a process.
   */
  readonly keepProcesses?: boolean;
  /**
   * With `keepProcesses`: called as the command starts, and true once what it runs is up though it has not
   * exited, as a dev server in the foreground never does. True ends the run as an exit of 0 would, the
   * command left running with the rest (`GateResult.stillRunning`). False or a throw leaves it to the exit.
   */
  readonly cameUp?: (running: RunningCommand) => Promise<boolean>;
  /**
   * Called when the gate has to wait for another gate to finish before it starts, with the number of
   * gates ahead of it. Never called for a gate that starts at once.
   */
  readonly onWaiting?: (ahead: number) => void;
  /**
   * True for 10db's install of a worktree's packages with pnpm: the sandbox opens pnpm's lock
   * directory for it, and its output calls it the install, not the gate, when a host was blocked.
   */
  readonly packageInstall?: boolean;
  /**
   * True for a caller that retries on the hosts the sandbox refused (an onboarding proof): every one is
   * reported, not the first ten, and also for a run that exited 0 or ran out of time, since a refused
   * download can leave a command that goes on or hangs.
   */
  readonly reportEveryBlockedHost?: boolean;
  /** Checkout-relative env files open for reading, never writing: a Docker live eval run only. */
  readonly dotEnvReadable?: readonly string[];
  /** The copy the gate's batch runs in (`copyIdForBatch`); absent or null for any other gate. */
  readonly copyId?: CopyId | null;
  /** The port of a pass's copy app: `PORT` and the app address are set last; see `GateRunInput.appPort`. */
  readonly appPort?: number;
  /** The address a start, sign-in or teardown command is told: see `GateRunInput.appUrl`. */
  readonly appUrl?: string;
  /**
   * This run's share of the cores, set in the sandboxed command's env (`GateRunInput.coreBudget`);
   * `limitGates` sets it. An unsandboxed gate ignores it.
   */
  readonly coreBudget?: CoreBudget;
  /**
   * The models a live eval run tries, set last in the sandboxed command's env and refused when the
   * name is reserved (`SandboxProfileError`, so nothing runs). Only the live-run path passes it; an
   * unsandboxed gate ignores it.
   */
  readonly modelEnv?: { readonly name: string; readonly value: string };
  /**
   * A provider key a live eval run spends: given to the sandbox's host env, never its command line, and replaced
   * by `[NAME]` in the log and the tail. Only the live-run path passes it; an unsandboxed gate ignores it.
   */
  readonly secretEnv?: { readonly name: string; readonly value: string };
  /**
   * Runs once the gate may start, after its slot and before its sandbox or command: work that must
   * not change the checkout under another running gate, such as bringing a batch's base in. A false
   * answer starts nothing, and the gate reports itself aborted.
   */
  readonly beforeStart?: () => Promise<boolean>;
  /**
   * Called once the gate holds its slot and `beforeStart` let it go, just before its sandbox and
   * command: lane time counts the gate from here, not from when it began waiting (Shape spec §8).
   */
  readonly onStarted?: () => void;
  /**
   * Called by `limitGates` once the gate holds its slot, before `beforeStart`, with what the wait and the
   * machine looked like: so a trial of more slots can be read from the runs it served.
   */
  readonly onSlot?: (slot: GateSlotFacts) => void;
}

/** How a gate's slot came: the wait for it, and the machine as the gate began. */
export interface GateSlotFacts {
  readonly slotWaitMs: number;
  /** The one-minute load average as the gate got its slot. */
  readonly loadAtStart: number;
  /** Gates already running when it got its slot. */
  readonly gatesRunning: number;
}

export interface GateRunner {
  run(request: GateRequest): Promise<GateResult>;
}

export interface GateRunnerOptions {
  /**
   * Every real gate runs under it: the gate runs code a lane wrote. Only tests whose gate commands
   * need no sandbox pass null, as they pass a null lane sandbox.
   */
  readonly sandbox: GateSandbox | null;
  readonly logger: Logger;
  /** The readable name an unsandboxed gate of a copy is told; a sandbox reads its own. */
  readonly copyName?: CopyNameOf;
}

const TAIL_BYTES = 4096;
/** How long a kept-process run waits for its last output after its command exits. */
const KEPT_OUTPUT_GRACE_MS = 250;
const TIMEOUT_EXIT = 124;
const ABORT_EXIT = 130;
/** The exit code of a gate whose sandbox could not start, as a shell reports a command it can't run. */
export const UNSTARTED_EXIT = 126;

/** What to spawn: the gate's sandbox, or with none, the command itself. */
interface Spawnable {
  readonly file: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  readonly cwd: string;
}

function unsandboxed(request: GateRequest, copyName: CopyNameOf): Spawnable {
  return {
    file: '/bin/sh',
    args: ['-c', request.command],
    env: withRunTarget(request.env, request, copyName),
    cwd: request.project.repoPath,
  };
}

/** A gate that never ran: its log and tail say why. */
function unstarted(logPath: string, message: string): GateResult {
  const text = `${message}\n`;
  try {
    mkdirSync(dirname(logPath), { recursive: true });
    writeFileSync(logPath, text);
  } catch {
    // The tail still carries the reason.
  }
  return {
    exitCode: UNSTARTED_EXIT,
    durationMs: 0,
    tail: text,
    logPath,
    timedOut: false,
    blockedHosts: [],
    aborted: false,
  };
}

/** A gate stopped before it started: nothing ran, so it has no output. */
export function stoppedGate(logPath: string): GateResult {
  return {
    exitCode: ABORT_EXIT,
    durationMs: 0,
    tail: '',
    logPath,
    timedOut: false,
    aborted: true,
    blockedHosts: [],
  };
}

/** Runs one spawnable in its own process group, logging its output, until it exits. */
function runGroup(
  target: Spawnable,
  request: GateRequest,
  timeoutMs: number,
  sandboxed: GateRun | null,
): Promise<GateResult> {
  const { logPath, signal, onSpawn } = request;
  mkdirSync(dirname(logPath), { recursive: true });
  const log = createWriteStream(logPath);
  const started = performance.now();
  let tail = '';
  let timedOut = false;
  let aborted = false;
  // Above lane work and below the builder's apps, so a lane can't starve the gate into a timeout.
  const launch = atPriority('gate', target.file, target.args);
  const child = spawn(launch.file, [...launch.args], {
    cwd: target.cwd,
    env: target.env,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  // Decoded per stream, so a character split between two chunks stays whole.
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  // A log that cannot be written must not take the daemon down; the gate still runs and reports its tail.
  log.on('error', () => undefined);
  // A kept process may still write after the verdict; the pipes keep draining, and nothing more is recorded.
  let finished = false;
  const over = new AbortController();
  const onData = (chunk: string): void => {
    if (finished) return;
    log.write(chunk);
    tail = (tail + chunk).slice(-TAIL_BYTES);
  };
  // Only a sandboxed gate has srt's proxy to refuse a host; its debug log shares the command's stderr.
  const filter =
    sandboxed === null
      ? null
      : createBlockedHostFilter({
          commandLines: sandboxed.commandLines,
          ...(request.reportEveryBlockedHost === true ? { maxHosts: Number.MAX_SAFE_INTEGER } : {}),
        });
  // A key a sandboxed run was handed never reaches the log or the tail: each stream is scrubbed apart.
  const secret = sandboxed === null ? undefined : request.secretEnv;
  const outScrub = secret === undefined ? null : createSecretScrubber(secret);
  const errScrub = secret === undefined ? null : createSecretScrubber(secret);
  const onErr = (chunk: string): void => {
    const text = errScrub === null ? chunk : errScrub.push(chunk);
    if (text !== '') onData(text);
  };
  child.stdout.on('data', (chunk: string) => {
    const text = outScrub?.push(chunk) ?? chunk;
    if (text !== '') onData(text);
  });
  child.stderr.on('data', (chunk: string) => {
    const kept = filter?.push(chunk) ?? chunk;
    if (kept !== '') onErr(kept);
  });
  const stopGroup = (): void => {
    over.abort();
    killGroup(child.pid);
  };
  // A real timer on purpose: it bounds a real child process, so the injected clock does not apply.
  const timer = setTimeout(() => {
    timedOut = true;
    stopGroup();
  }, timeoutMs);
  const onAbort = (): void => {
    aborted = true;
    stopGroup();
  };
  if (signal?.aborted) onAbort();
  else signal?.addEventListener('abort', onAbort, { once: true });
  const endLog = (done: () => void): void => {
    if (log.destroyed) done();
    else log.end(done);
  };
  return new Promise<GateResult>((resolve, reject) => {
    child.on('error', (error) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      endLog(() => {
        reject(error);
      });
    });
    const finish = (code: number | null, stillRunning = false): void => {
      if (finished) return;
      over.abort();
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      const keeps = request.keepProcesses === true && code === 0 && !timedOut && !aborted;
      // Whatever the gate left running in its group must not outlive its verdict, but a started app's.
      if (!keeps) stopGroup();
      const rest = filter?.end() ?? '';
      if (rest !== '') onErr(rest);
      for (const scrub of [outScrub, errScrub]) {
        const held = scrub?.end() ?? '';
        if (held !== '') onData(held);
      }
      // A gate that died by a signal has no code, and fails.
      const exitCode = timedOut ? TIMEOUT_EXIT : aborted ? ABORT_EXIT : (code ?? 1);
      // A gate that passed, timed out or was stopped has nothing to ask about.
      const noAsk = exitCode === 0 || timedOut || aborted;
      const seen = [...(filter?.blocked() ?? [])];
      const blockedHosts =
        !noAsk || (request.reportEveryBlockedHost === true && !aborted) ? seen : [];
      // Said last, so the evidence keeps it however much the gate printed before.
      const dockerRefused = sandboxed?.dockerRefused() === true;
      if (dockerRefused) onData(`\n${DOCKER_REFUSAL}\n`);
      // A run that exited 0 reports the hosts it was refused but says nothing in its output: it succeeded.
      if (blockedHosts.length > 0 && exitCode !== 0)
        onData(
          blockedHostsNote(
            blockedHosts,
            request.packageInstall === true ? BlockedRun.Install : BlockedRun.Gate,
          ),
        );
      finished = true;
      endLog(() => {
        resolve({
          blockedHosts,
          exitCode,
          durationMs: Math.round(performance.now() - started),
          tail,
          logPath,
          timedOut,
          aborted,
          ...(dockerRefused ? { dockerRefused: true } : {}),
          ...(keeps ? { release: () => Promise.resolve() } : {}),
          ...(keeps && stillRunning ? { stillRunning: true } : {}),
          ...(keeps && filter !== null && request.reportEveryBlockedHost === true
            ? { blockedHostsNow: () => [...filter.blocked()] }
            : {}),
        });
      });
    };
    child.on('close', (code) => {
      finish(code);
    });
    if (request.keepProcesses === true)
      // What the command started may hold its output open for as long as it runs, so its own exit is the
      // verdict, after a moment for the last of its output to arrive. A real timer on purpose.
      child.on('exit', (code) => {
        over.abort();
        setTimeout(() => {
          finish(code);
        }, KEPT_OUTPUT_GRACE_MS).unref();
      });
    if (child.pid !== undefined && onSpawn) {
      try {
        onSpawn(child.pid);
      } catch (error) {
        // The caller could not record the group, so nothing may keep running unobserved.
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        stopGroup();
        // The log may still be opening; a caller that removes its directory next must not race it.
        endLog(() => {
          reject(error instanceof Error ? error : new Error(String(error)));
        });
        return;
      }
    }
    if (request.keepProcesses === true && request.cameUp !== undefined && child.pid !== undefined)
      request.cameUp({ pid: child.pid, inSandbox: sandboxed !== null, over: over.signal }).then(
        (up) => {
          // A command that exited meanwhile, or is being ended, gives the verdict itself.
          if (up && !over.signal.aborted) finish(0, true);
        },
        () => undefined,
      );
  });
}

/** Says in the daemon log what the end of a gate stopped in the project's containers. */
function logContainerWork(logger: Logger, work: GateContainerWork | null): void {
  if (work === null) return;
  const { runId } = work;
  for (const container of work.stoppedContainers)
    logger.info({ gateRun: runId, container }, 'stopped a container the gate ran');
  for (const p of work.signalled)
    logger.info(
      { gateRun: runId, container: p.container, pid: p.pid, command: p.command, signal: p.signal },
      'stopped a process the gate started in a container',
    );
  for (const failure of work.failures)
    logger.warn(
      {
        gateRun: runId,
        what: failure.what,
        err: failure.error instanceof Error ? failure.error.message : String(failure.error),
      },
      'could not stop what the gate started in a container',
    );
}

/** Runs the project's gate command itself, because "done" means the gate passed. */
export function createGateRunner(options: GateRunnerOptions): GateRunner {
  return {
    async run(request) {
      if (request.beforeStart && !(await request.beforeStart()))
        return stoppedGate(request.logPath);
      const timeoutMs =
        typeof request.timeoutMs === 'function' ? request.timeoutMs() : request.timeoutMs;
      request.onStarted?.();
      if (options.sandbox === null)
        return runGroup(
          unsandboxed(request, options.copyName ?? noCopyName),
          request,
          timeoutMs,
          null,
        );
      let sandboxed: GateRun;
      try {
        sandboxed = await options.sandbox.forRun({
          project: request.project,
          env: request.env,
          rules: request.rules,
          checkouts: request.checkouts,
          command: request.command,
          ...(request.packageInstall === true ? { packageInstall: true } : {}),
          ...(request.dotEnvReadable === undefined
            ? {}
            : { dotEnvReadable: request.dotEnvReadable }),
          copyId: request.copyId ?? null,
          ...(request.appPort === undefined ? {} : { appPort: request.appPort }),
          ...(request.appUrl === undefined ? {} : { appUrl: request.appUrl }),
          ...(request.coreBudget === undefined ? {} : { coreBudget: request.coreBudget }),
          ...(request.modelEnv === undefined ? {} : { modelEnv: request.modelEnv }),
          ...(request.secretEnv === undefined ? {} : { secretEnv: request.secretEnv }),
        });
      } catch (error) {
        if (error instanceof SandboxProfileError || error instanceof SandboxTempDirError)
          return unstarted(
            request.logPath,
            `10db could not start the gate's sandbox: ${error.message}`,
          );
        throw error;
      }
      const dispose = async (): Promise<void> => {
        // Killing the group ends a `docker compose exec` client, never what it started in a container.
        logContainerWork(options.logger, await sandboxed.stopContainerWork());
        try {
          await sandboxed.dispose();
        } catch (error) {
          options.logger.warn(
            { err: error instanceof Error ? error.message : String(error) },
            "the gate's temp dir could not be removed",
          );
        }
      };
      let kept = false;
      try {
        const result = await runGroup(sandboxed, request, timeoutMs, sandboxed);
        // What a started app left running still uses the sandbox's temp dir; its owner removes it.
        if (result.release === undefined) return result;
        kept = true;
        return { ...result, release: dispose };
      } finally {
        if (!kept) await dispose();
      }
    },
  };
}
