import {
  constants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { BatchId } from '@10db/contracts';
import type { Logger } from '../log';

/**
 * The folder in a fix batch's copy that holds its failing jobs' full logs. A lane reads its own copy
 * with every tool it has, a command on any provider among them, which it can't do with the data
 * directory or the worktree root. Its own `.gitignore` ignores everything in it, itself too, so the
 * logs never show as changes and never reach a commit.
 */
export const CI_LOGS_IN_COPY = '.10db-ci-logs';

/**
 * The copy already holds something at `CI_LOGS_IN_COPY`. The copy is cut from a branch a lane wrote, so that
 * entry may be a symlink out of the copy; the daemon, which runs outside the sandbox, never writes through it.
 */
export class CiLogsPathTakenError extends Error {
  override readonly name = 'CiLogsPathTakenError';
  constructor(path: string) {
    super(`${path} already exists in the copy, so its CI logs were not put there`);
  }
}

const STAGED_CI_LOGS = 'ci-logs';

/** Where a fix batch's logs are staged, outside any copy, for as long as its worktree may be cut. */
export function stagedCiLogsDir(worktreeRoot: string, batchId: BatchId): string {
  return join(worktreeRoot, STAGED_CI_LOGS, batchId);
}

/**
 * Removes the staged logs of a batch that is never cut again: a finished one, or one that is deleted
 * or was never made. A failure is only logged: the next start's sweep tries again.
 */
export function removeStagedCiLogs(worktreeRoot: string, batchId: BatchId, logger: Logger): void {
  try {
    // oxlint-disable-next-line 10db/no-sync-tree-removal -- only 10db fills this tree, with a few logs
    rmSync(stagedCiLogsDir(worktreeRoot, batchId), { recursive: true, force: true });
  } catch (error) {
    logger.warn(
      { batchId, err: error instanceof Error ? error.message : String(error) },
      'staged CI logs not removed',
    );
  }
}

/** Removes the staged logs of every batch not in `keep`. An entry not named for a batch stays. */
export function sweepStagedCiLogs(
  worktreeRoot: string,
  keep: ReadonlySet<BatchId>,
  logger: Logger,
): void {
  const staged = join(worktreeRoot, STAGED_CI_LOGS);
  let names: string[];
  try {
    if (!existsSync(staged)) return;
    names = readdirSync(staged);
  } catch (error) {
    logger.warn(
      { err: error instanceof Error ? error.message : String(error) },
      'staged CI logs not swept',
    );
    return;
  }
  for (const name of names) {
    const id = BatchId.safeParse(name);
    if (id.success && !keep.has(id.data)) removeStagedCiLogs(worktreeRoot, id.data, logger);
  }
}

/** Saves each log, by file name, in `dir`. */
export function stageCiLogs(
  dir: string,
  logs: readonly { readonly name: string; readonly text: string }[],
): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const { name, text } of logs) writeFileSync(join(dir, name), text, { mode: 0o600 });
}

/**
 * Copies the staged logs into the fresh copy at `copyPath`, under `CI_LOGS_IN_COPY`, and returns how
 * many. The staged logs stay, so a cut that starts over (after a restart) carries them again. A
 * batch with none staged carries none.
 */
export function carryCiLogs(staged: string, copyPath: string): number {
  if (!existsSync(staged)) return 0;
  const names = readdirSync(staged).filter((name) => name.endsWith('.log'));
  if (names.length === 0) return 0;
  const into = join(copyPath, CI_LOGS_IN_COPY);
  // Made here, never reused: an entry the branch brought (a symlink, a file, a folder) is refused, and every
  // file is created new, so nothing is written through a link.
  if (lstatSync(into, { throwIfNoEntry: false }) !== undefined)
    throw new CiLogsPathTakenError(into);
  mkdirSync(into, { mode: 0o700 });
  writeFileSync(join(into, '.gitignore'), '*\n', { flag: 'wx' });
  for (const name of names)
    copyFileSync(join(staged, name), join(into, name), constants.COPYFILE_EXCL);
  return names.length;
}
