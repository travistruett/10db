import type { SystemCheckDto } from '@10db/contracts';
import type { Clock, Timer } from '../clock';
import { SIGN_IN_FOLDER_VARS } from './launch-vars';
import type { LoginEnv } from './login-env';

/** How long after each failed read the next one starts; the last repeats. */
const TRY_AGAIN_MS = [5_000, 30_000, 2 * 60_000, 10 * 60_000] as const;
/** How many reads fail before the builder is told: a Mac that sleeps or is busy as 10db starts reads fine soon after. */
const TOLD_AFTER = 4;
/** A later read holds nothing up, so a slow shell gets longer than the start gives it. */
const LATER_READ_MS = 30_000;

/** The builder's login environment as last read. It holds secrets, so it lives in daemon memory only. */
export interface LoginEnvReader {
  /** What new sessions and commands start from: ask each time, since a later read replaces it. */
  vars(): Readonly<Record<string, string>>;
  /** What the builder has to act on, with a null warning for nothing: a read 10db is still trying again is not theirs. */
  status(): SystemCheckDto['loginEnv'];
  /** Reads again now if the last read failed (Try Again). Never rejects. */
  tryAgain(): Promise<void>;
  /** Reads no more, and kills a read that is running. */
  stop(): void;
}

/**
 * Reads the login environment once, then keeps trying behind a running daemon until a read works. A daemon that
 * read it once and gave up would run every session without the builder's tools until its next start.
 */
export async function startLoginEnvReader(opts: {
  readonly read: (how: {
    readonly timeoutMs?: number;
    readonly signal: AbortSignal;
  }) => Promise<LoginEnv>;
  readonly clock: Clock;
}): Promise<LoginEnvReader> {
  const stopping = new AbortController();
  const { signal } = stopping;
  const first = await opts.read({ signal });
  let vars = first.vars;
  let problem = first.warning;
  let failed = problem === null ? 0 : 1;
  let timer: Timer | null = null;
  let reading: Promise<void> | null = null;

  function adopt(read: LoginEnv): void {
    failed = 0;
    // The sandboxes close these folders, and the default account takes its own, as the daemon starts: one named
    // later would be a sign-in folder that nothing closes.
    const isFolder = (name: string): boolean =>
      SIGN_IN_FOLDER_VARS.some((folder) => folder === name);
    vars = Object.fromEntries([
      ...Object.entries(read.vars).filter(([name]) => !isFolder(name)),
      ...Object.entries(first.vars).filter(([name]) => isFolder(name)),
    ]);
    const moved = SIGN_IN_FOLDER_VARS.filter((name) => read.vars[name] !== first.vars[name]);
    problem =
      moved.length === 0
        ? null
        : `10db read your login shell only after it had started, and its ${moved.join(' and ')} is not the one 10db started with. Quit 10db and open it again to use the sign-in there.`;
  }

  async function readAgain(): Promise<void> {
    const read = await opts.read({ timeoutMs: LATER_READ_MS, signal });
    if (signal.aborted) return;
    if (read.warning === null) {
      adopt(read);
      return;
    }
    failed += 1;
    problem = read.warning;
    tryLater();
  }

  function again(): Promise<void> {
    timer?.cancel();
    reading ??= readAgain().finally(() => {
      reading = null;
    });
    return reading;
  }

  function tryLater(): void {
    const wait = TRY_AGAIN_MS[Math.min(failed, TRY_AGAIN_MS.length) - 1];
    timer = opts.clock.setTimeout(() => void again(), wait ?? 0);
  }

  if (failed > 0) tryLater();
  return {
    vars: () => vars,
    status: () => ({
      warning: failed === 0 || failed >= TOLD_AFTER ? problem : null,
      needsRestart: failed === 0 && problem !== null,
    }),
    tryAgain: () => (failed === 0 || signal.aborted ? Promise.resolve() : again()),
    stop: () => {
      timer?.cancel();
      stopping.abort();
    },
  };
}
