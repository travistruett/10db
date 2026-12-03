import { execFile } from 'node:child_process';
import { LsofUnreadableError, lsofFailureMessage } from './errors';

/** The absolute path, never `lsof` from `PATH`. */
export const LSOF_BINARY = '/usr/sbin/lsof';

/** What a run that exited with a status prints when its output is only part of the answer. */
export const PartialOutput = {
  /** Any output counts: lsof exits 1 when some of what it was asked about is gone and still prints the rest. */
  Accept: 'accept',
  /** Only exit 1 with nothing printed counts (nothing matched); anything else is a partial view and unreadable. */
  OnlyEmpty: 'only-empty',
} as const;
export type PartialOutput = (typeof PartialOutput)[keyof typeof PartialOutput];

export interface RunLsofOptions {
  /** How long lsof may run before it is killed. */
  readonly timeoutMs: number;
  /** Node's default when absent. */
  readonly maxBuffer?: number;
  /** An aborted signal rejects with the abort error itself, not LsofUnreadableError. */
  readonly signal?: AbortSignal | undefined;
  readonly partial: PartialOutput;
}

/**
 * Runs `lsof` with an argument list and a fixed env, killing it for good on a timeout, and resolves with its stdout.
 * A run that exited with a status resolves per `partial`; one killed, over its buffer or never run rejects with
 * LsofUnreadableError.
 */
export function runLsof(args: readonly string[], options: RunLsofOptions): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      LSOF_BINARY,
      [...args],
      {
        env: { LC_ALL: 'C' },
        timeout: options.timeoutMs,
        killSignal: 'SIGKILL',
        encoding: 'utf8',
        ...(options.maxBuffer === undefined ? {} : { maxBuffer: options.maxBuffer }),
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      },
      (error, stdout) => {
        if (error === null) {
          resolve(stdout);
          return;
        }
        if (options.signal?.aborted === true) {
          // Node's AbortError, whose caller asked for the stop.
          const stopped: unknown = error;
          reject(
            stopped instanceof Error ? stopped : new LsofUnreadableError(lsofFailureMessage(error)),
          );
          return;
        }
        if (error.killed === true || typeof error.code !== 'number') {
          reject(new LsofUnreadableError(lsofFailureMessage(error), { cause: error }));
          return;
        }
        if (options.partial === PartialOutput.Accept) {
          resolve(stdout);
          return;
        }
        if (error.code === 1 && stdout === '') {
          resolve('');
          return;
        }
        reject(
          new LsofUnreadableError(`lsof exited with ${String(error.code)} and partial output`, {
            cause: error,
          }),
        );
      },
    );
  });
}
