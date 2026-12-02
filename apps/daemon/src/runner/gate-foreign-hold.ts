import { readFile } from 'node:fs/promises';
import type { DbReader, WorkstreamRow } from '@10db/db';
import { pause, type Clock } from '../clock';
import { readGateFailures } from '../delivery';
import type { Git } from '../git';
import { foreignGateFailure } from './gate-foreign-failure';
import { foreignOwner, type ForeignOwner } from './gate-foreign-owner';

/** How long a gate held on another task's files waits between looks at the folder. */
export const GATE_FILES_POLL_MS = 5_000;
/** The most of a failing step's log read for the files it names. */
const LOG_BYTES_MAX = 256 * 1024;

type HoldGit = Pick<Git, 'changedPaths' | 'secretPaths'>;

/** A failed gate that blamed only files another live task left uncommitted. */
export interface ForeignHold {
  readonly paths: readonly string[];
  readonly owner: ForeignOwner;
}

async function readCapped(path: string | null): Promise<string> {
  if (path === null) return '';
  const text = await readFile(path, 'utf8').catch(() => '');
  return text.slice(-LOG_BYTES_MAX);
}

/**
 * Whether a failed gate in the project's own folder failed only on files another task left uncommitted
 * there (`own` being the run's own files, which it must not hold), and which live task could settle them.
 * Null when it did not, or no other task is live: the failure is the run's.
 */
export async function foreignGateHold(
  deps: { readonly db: DbReader; readonly git: HoldGit },
  input: {
    readonly row: WorkstreamRow;
    readonly checkout: string;
    readonly tail: string;
    readonly own: readonly string[];
  },
): Promise<ForeignHold | null> {
  const changed = await deps.git.changedPaths(input.checkout);
  const secret = new Set(await deps.git.secretPaths(input.checkout, changed));
  const own = new Set(input.own);
  const foreign = changed.filter((p) => !secret.has(p) && !own.has(p));
  if (foreign.length === 0) return null;
  const steps = await readGateFailures(input.checkout, input.tail);
  const logs = await Promise.all(steps.map((s) => readCapped(s.logPath)));
  const paths = foreignGateFailure({
    output: [input.tail, ...logs].join('\n'),
    failingTestFiles: steps.flatMap((s) => s.tests.map((t) => t.file)),
    foreign,
    own: input.own,
  });
  if (paths === null) return null;
  const owner = foreignOwner(deps.db, input.row, paths);
  return owner === null ? null : { paths, owner };
}

/**
 * Waits until none of `paths` is left uncommitted in the folder, or no other task is live to settle them
 * ('settled': the gate runs again), or `signal` aborts ('stopped').
 */
export async function waitForForeignFiles(
  deps: { readonly db: DbReader; readonly git: HoldGit; readonly clock: Clock },
  input: {
    readonly row: WorkstreamRow;
    readonly checkout: string;
    readonly paths: readonly string[];
    readonly signal: AbortSignal;
  },
): Promise<'settled' | 'stopped'> {
  for (;;) {
    if (!(await pause(deps.clock, GATE_FILES_POLL_MS, input.signal))) return 'stopped';
    // A folder git can't read is not known to be unsettled: the gate runs again and says.
    const changed = await deps.git.changedPaths(input.checkout).catch(() => null);
    if (changed === null || !input.paths.some((p) => changed.includes(p))) return 'settled';
    if (foreignOwner(deps.db, input.row, input.paths) === null) return 'settled';
  }
}
