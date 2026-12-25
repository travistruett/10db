import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { promisify } from 'node:util';
import { z } from 'zod';
import { equalOrUnder } from '../git';
import { LsofPid, lsofList, lsofOne, lsofRecords, LsofUnreadableError } from '../lsof';

const execFileAsync = promisify(execFile);

/** How long `lsof` may take to list every process's working directory. */
const LSOF_TIMEOUT_MS = 30_000;

/** The most output read from `lsof`: one short block per process. */
const LSOF_MAX_BYTES = 32 * 1024 * 1024;

/** One process of `lsof -Fn` output: its pid and the name of its working directory. */
const Process = z.object({ p: lsofOne(LsofPid), n: lsofList(z.string()) });

/** Each process's working directories; null when the output can't be read. */
function processDirs(out: string): z.output<typeof Process>[] | null {
  try {
    return lsofRecords(out, Process);
  } catch (error) {
    if (error instanceof LsofUnreadableError) return null;
    throw error;
  }
}

/**
 * How many processes have `path` or a directory under it as their working directory, read from
 * `lsof -a -d cwd -Fn`. `lsof` exits 1 when nothing matches, so exit 0 or 1 is read, and 1 with no output
 * is no process. Null when `lsof` can't be started, exits with another code, times out or prints
 * a line that can't be read: the answer is unknown, and a caller treats unknown as in use.
 */
export async function processesIn(path: string): Promise<number | null> {
  let root: string;
  try {
    root = realpathSync(path);
  } catch {
    return null;
  }
  let out: string;
  try {
    out = (
      await execFileAsync('lsof', ['-a', '-d', 'cwd', '-Fn'], {
        timeout: LSOF_TIMEOUT_MS,
        maxBuffer: LSOF_MAX_BYTES,
        encoding: 'utf8',
      })
    ).stdout;
  } catch (error) {
    // The exit code and output of a child process are not typed: read them as a boundary.
    const exited = z.object({ code: z.literal(1), stdout: z.string() }).safeParse(error);
    if (!exited.success) return null;
    out = exited.data.stdout;
  }
  return (
    processDirs(out)?.filter(({ n }) => n.some((dir) => equalOrUnder(dir, root))).length ?? null
  );
}
