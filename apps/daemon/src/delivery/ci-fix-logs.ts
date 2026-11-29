import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BatchId } from '@10db/contracts';

/**
 * The folder in a fix batch's copy that holds its failing jobs' full logs. A lane reads its own copy
 * with every tool it has, a command on any provider among them, which it can't do with the data
 * directory or the worktree root. Its own `.gitignore` ignores everything in it, itself too, so the
 * logs never show as changes and never reach a commit.
 */
export const CI_LOGS_IN_COPY = '.10db-ci-logs';

/** Where a fix batch's logs wait, outside any copy, until its worktree is cut. */
export function stagedCiLogsDir(worktreeRoot: string, batchId: BatchId): string {
  return join(worktreeRoot, 'ci-logs', batchId);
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
  mkdirSync(into, { recursive: true });
  writeFileSync(join(into, '.gitignore'), '*\n');
  for (const name of names) copyFileSync(join(staged, name), join(into, name));
  return names.length;
}
