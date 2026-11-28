import { invoke } from '@tauri-apps/api/core';
import { z } from 'zod';
import { isTauri } from '../desktop/tauri';

/** What the shell knows about the daemon's start, from its `startup_status` command. */
const ShellStartupSchema = z.object({
  /** When the shell started the daemon, in ms since the epoch; null before it has. */
  daemonStartedAt: z.number().nullable(),
  /** The daemon's own startup steps, as it wrote them before its API was up. */
  steps: z.array(z.object({ label: z.string().min(1), at: z.number() })),
  /** Set once the daemon process has exited and is not coming back by itself. */
  exit: z
    .object({
      /** One line on why, in words. */
      reason: z.string(),
      /** The last lines of the sidecar log. */
      detail: z.string(),
    })
    .nullable(),
  /** The commit this window was relaunched to install; null for an ordinary start. */
  updatingTo: z.string().nullable(),
});
export type ShellStartup = z.infer<typeof ShellStartupSchema>;

/** Reads the shell's side of the start; null where there is no shell (a browser). */
export type ShellStartupReader = () => Promise<ShellStartup | null>;

export const readShellStartup: ShellStartupReader = async () => {
  if (!isTauri()) return null;
  return ShellStartupSchema.parse(await invoke('startup_status'));
};

/** Reveals the sidecar log in Finder; a no-op in a browser. */
export async function openStartupLog(): Promise<void> {
  if (isTauri()) await invoke('open_sidecar_log');
}

/** Asks the shell to start the daemon again after it gave up; a no-op in a browser. */
export async function retryDaemonStart(): Promise<void> {
  if (isTauri()) await invoke('retry_daemon_start');
}

/** One attempt to reach the daemon: when it ended and why it failed, or null when it answered. */
export interface ConnectionAttempt {
  readonly number: number;
  readonly at: number;
  readonly error: string | null;
}

export const StepOutcome = {
  Done: 'done',
  /** The step the start is on now. */
  Current: 'current',
  Failed: 'failed',
} as const;
export type StepOutcome = (typeof StepOutcome)[keyof typeof StepOutcome];

export interface StartupStep {
  readonly key: string;
  readonly label: string;
  /** Milliseconds from the window loading. */
  readonly after: number;
  readonly outcome: StepOutcome;
  /** Under a stuck step: why it is stuck. */
  readonly problem: string | null;
}

/** How many connection attempts the list keeps; a long wait would otherwise run it off the window. */
const ATTEMPTS_SHOWN = 4;

/**
 * The steps of the start so far, oldest first: the window loading, the steps the shell and the daemon
 * report, and the latest connection attempts. The last one is the step the start is on, or the one it
 * stopped at when `stopped` says why.
 */
export function startupSteps(input: {
  readonly loadedAt: number;
  readonly shell: ShellStartup | null;
  readonly attempts: readonly ConnectionAttempt[];
  readonly answered: boolean;
  /** Why the start can't go on, or null while it still can. */
  readonly stopped: string | null;
}): StartupStep[] {
  const { loadedAt, shell, attempts, answered, stopped } = input;
  const at = (epoch: number): number => Math.max(0, epoch - loadedAt);
  const steps: StartupStep[] = [
    {
      key: 'window',
      label: 'Window loaded',
      after: 0,
      outcome: StepOutcome.Done,
      problem: null,
    },
  ];
  if (shell !== null && shell.daemonStartedAt !== null) {
    steps.push({
      key: 'daemon-started',
      label: 'Daemon started',
      after: at(shell.daemonStartedAt),
      outcome: StepOutcome.Done,
      problem: null,
    });
  }
  for (const [index, step] of (shell === null ? [] : shell.steps).entries()) {
    steps.push({
      key: `daemon-${String(index)}`,
      label: step.label,
      after: at(step.at),
      outcome: StepOutcome.Done,
      problem: null,
    });
  }
  const skipped = Math.max(0, attempts.length - ATTEMPTS_SHOWN);
  for (const attempt of attempts.slice(skipped)) {
    const failed = attempt.error !== null;
    steps.push({
      key: `attempt-${String(attempt.number)}`,
      label: failed
        ? `Asked the daemon, try ${String(attempt.number)}: no answer yet`
        : 'Daemon answered',
      after: at(attempt.at),
      outcome: StepOutcome.Done,
      problem: null,
    });
  }
  // The shell and the daemon report on their own clocks; the list reads in the order things happened.
  steps.sort((a, b) => a.after - b.after);
  if (!answered) {
    const last = steps[steps.length - 1];
    if (last !== undefined) {
      steps[steps.length - 1] = {
        ...last,
        outcome: stopped === null ? StepOutcome.Current : StepOutcome.Failed,
        problem: stopped ?? attempts[attempts.length - 1]?.error ?? null,
      };
    }
  }
  return steps;
}

/** The step the daemon reported last, as the status line names it; "Starting 10db…" before it reports one. */
export function currentStepText(shell: ShellStartup | null): string {
  const latest = shell?.steps[shell.steps.length - 1];
  return latest === undefined ? 'Starting 10db…' : `${latest.label}…`;
}

/** The first seven characters of a commit, as a build is named. */
export function shortCommit(commit: string): string {
  return commit.slice(0, 7);
}

/** "0.4 s", for a step's time since the window loaded. */
export function formatAfter(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}
