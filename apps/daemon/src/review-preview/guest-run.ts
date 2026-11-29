import {
  APP_URL_VARIABLE,
  GUEST_ID_VARIABLE,
  REVIEW_GENERATION_VARIABLE,
  REVIEW_SHELL_ORIGIN_VARIABLE,
  type PermissionRuleDto,
  type ReviewLinkId,
} from '@10db/contracts';
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import type { GateResult, GateRunner } from '../verify';

// How a guest command runs (`2026-11-27-10db-review-links-design.md` §5.4): the unslotted gate runner,
// as the preview's command runs, in the generation's worktree. The build gets the project's rules, so
// its hosts; the start, sign-in and teardown get none. Docker follows the link's `guestDocker` alone: no project id is
// passed, so the gate's automatic Docker never turns on. The gate's sandbox reads no `.env*` and
// passes no secret-named variable.

export const GuestPhase = {
  Build: 'build',
  Start: 'start',
  Login: 'login',
  Teardown: 'teardown',
} as const;
export type GuestPhase = (typeof GuestPhase)[keyof typeof GuestPhase];

/**
 * How long a killed command's run may take to settle. The gate's run ends when its output closes, and a
 * process that left the group can hold that open forever: past this, what the ledger saw is ended and
 * the run is answered as stopped or timed out.
 */
const SETTLE_AFTER_KILL_MS = 10_000;
/** The output a run answered without the gate keeps. */
const TAIL_BYTES = 4096;
/** The exit codes the gate gives a run that timed out and one that was stopped. */
const TIMEOUT_EXIT = 124;
const ABORT_EXIT = 130;

/** The longest a timer can wait: the start command runs until it is stopped. */
const NO_TIMEOUT_MS = 2 ** 31 - 1;

const TIMEOUT_MS: Readonly<Record<GuestPhase, number>> = {
  [GuestPhase.Build]: 20 * 60_000,
  [GuestPhase.Start]: NO_TIMEOUT_MS,
  [GuestPhase.Login]: 60_000,
  [GuestPhase.Teardown]: 2 * 60_000,
};

export interface GuestRunInput {
  readonly gate: GateRunner;
  readonly phase: GuestPhase;
  readonly command: string;
  /** The generation's worktree: the command's folder, which the gate's sandbox lets it write. */
  readonly worktree: string;
  readonly docker: boolean;
  /** The project's stored rules: only the build is given them. */
  readonly projectRules: readonly Pick<PermissionRuleDto, 'toolName' | 'pattern'>[];
  /** The session env; under the sandbox only its allowlisted names reach the command. */
  readonly env: Readonly<Record<string, string>>;
  readonly linkId: ReviewLinkId;
  readonly generation: number;
  /** `https://<label>.<domain>`, which may frame the app. */
  readonly shellOrigin: string;
  /** The loopback port the server listens on; null for the build, which runs before one is picked. */
  readonly port: number | null;
  readonly logPath: string;
  readonly checkouts: readonly string[];
  readonly signal: AbortSignal;
  readonly onSpawn?: (pid: number) => void;
  /** Ends what is left of a run that won't settle once it was killed: its ledger's processes. */
  readonly endStuck?: () => Promise<void>;
}

/** A gate run that failed with something other than an `Error`. */
class GuestRunError extends Error {
  override readonly name = 'GuestRunError';
}

/** The last 4 KB of a command's log; empty when it can't be read. */
export function logTail(path: string): string {
  try {
    const fd = openSync(path, 'r');
    try {
      const size = fstatSync(fd).size;
      const length = Math.min(size, TAIL_BYTES);
      const buffer = Buffer.alloc(length);
      readSync(fd, buffer, 0, length, size - length);
      return buffer.toString('utf8');
    } finally {
      closeSync(fd);
    }
  } catch {
    return '';
  }
}

/**
 * Runs one guest command through the gate runner, with loopback on: a link needs Allow loopback. It
 * answers within 10 s of its abort or its timeout, whether or not the gate's run settles.
 */
export function guestRun(input: GuestRunInput): Promise<GateResult> {
  const started = Date.now();
  const timeoutMs = TIMEOUT_MS[input.phase];
  const run = startRun(input, timeoutMs);
  return new Promise<GateResult>((resolve, reject) => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    let answered = false;
    const answer = (fn: () => void): void => {
      if (answered) return;
      answered = true;
      for (const timer of timers) clearTimeout(timer);
      input.signal.removeEventListener('abort', onAbort);
      fn();
    };
    const giveUp = (timedOut: boolean): void => {
      void (input.endStuck?.() ?? Promise.resolve())
        .catch(() => undefined)
        .then(() => {
          answer(() => {
            resolve({
              exitCode: timedOut ? TIMEOUT_EXIT : ABORT_EXIT,
              durationMs: Date.now() - started,
              tail: logTail(input.logPath),
              logPath: input.logPath,
              timedOut,
              aborted: !timedOut,
              blockedHosts: [],
            });
          });
        });
    };
    // Real timers on purpose: they bound a real child process, as the gate's own timeout does.
    const onAbort = (): void => {
      timers.push(
        setTimeout(() => {
          giveUp(false);
        }, SETTLE_AFTER_KILL_MS),
      );
    };
    if (input.signal.aborted) onAbort();
    else input.signal.addEventListener('abort', onAbort, { once: true });
    if (timeoutMs !== NO_TIMEOUT_MS)
      timers.push(
        setTimeout(() => {
          giveUp(true);
        }, timeoutMs + SETTLE_AFTER_KILL_MS),
      );
    run.then(
      (result) => {
        answer(() => {
          resolve(result);
        });
      },
      (error: unknown) => {
        answer(() => {
          reject(error instanceof Error ? error : new GuestRunError(String(error)));
        });
      },
    );
  });
}

function startRun(input: GuestRunInput, timeoutMs: number): Promise<GateResult> {
  return input.gate.run({
    project: { repoPath: input.worktree, sandboxLoopback: true, sandboxDocker: input.docker },
    command: input.command,
    logPath: input.logPath,
    timeoutMs,
    env: {
      ...input.env,
      [GUEST_ID_VARIABLE]: input.linkId,
      [REVIEW_GENERATION_VARIABLE]: String(input.generation),
      [REVIEW_SHELL_ORIGIN_VARIABLE]: input.shellOrigin,
      ...(input.port === null
        ? {}
        : { [APP_URL_VARIABLE]: `http://127.0.0.1:${String(input.port)}` }),
    },
    rules: input.phase === GuestPhase.Build ? input.projectRules : [],
    checkouts: input.checkouts,
    signal: input.signal,
    ...(input.onSpawn === undefined ? {} : { onSpawn: input.onSpawn }),
  });
}
