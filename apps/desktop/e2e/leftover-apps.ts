import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import { z } from 'zod';
import { E2E_DIR } from './paths';

// After a run, no process may still have its working directory in the run's folder: a pass's copy runs
// its app there, and the daemon stops every app it started when it ends. `since` is when the run began.
export function leftoverApps(since: Date): string[] {
  // lsof prints real paths; the temp dir is a symlink on macOS.
  const root = realpathSync(E2E_DIR);
  return process.platform === 'linux' ? fromProc(root) : fromLsof(root, mayBeLeft(root, since));
}

// Linux names each process's working directory in /proc, so no lsof is needed (a container may lack it).
function fromProc(root: string): string[] {
  const found: string[] = [];
  for (const pid of readdirSync('/proc').filter((name) => /^\d+$/.test(name))) {
    let cwd: string;
    let command: string;
    try {
      cwd = readlinkSync(`/proc/${pid}/cwd`);
      command = readFileSync(`/proc/${pid}/comm`, 'utf8').trim();
    } catch {
      // The process ended, or isn't ours to read.
      continue;
    }
    if (cwd.startsWith(root)) found.push(`${pid} ${command} ${cwd}`);
  }
  return found;
}

const Process = z.object({
  pid: z.coerce.number().int(),
  ppid: z.coerce.number().int(),
  uid: z.coerce.number().int(),
  startedAt: z.coerce.date(),
  command: z.string(),
});
type Process = z.infer<typeof Process>;

// A line of `ps -o pid=,ppid=,uid=,lstart=,command=`; `lstart` is five words (`Thu Oct 30 12:00:00 2026`).
const PS_LINE =
  /^\s*(?<pid>\d+)\s+(?<ppid>\d+)\s+(?<uid>-?\d+)\s+(?<startedAt>\S+\s+\S+\s+\d+\s+\d+:\d+:\d+\s+\d{4})\s+(?<command>.*)$/;

class ProcessTableError extends Error {
  override readonly name = 'ProcessTableError';
}

function processTable(): Process[] {
  const out = execFileSync('/bin/ps', ['-axww', '-o', 'pid=,ppid=,uid=,lstart=,command='], {
    encoding: 'utf8',
    env: { ...process.env, LC_ALL: 'C' },
    maxBuffer: 64 * 1024 * 1024,
  });
  const table = out.split('\n').flatMap((line) => {
    const fields = PS_LINE.exec(line)?.groups;
    return fields === undefined ? [] : [Process.parse(fields)];
  });
  // A table without this very process was misread, and would pass whatever was left running.
  if (!table.some((row) => row.pid === process.pid)) {
    throw new ProcessTableError('could not read the process table from ps');
  }
  return table;
}

// The pids a run could have left running, so lsof reads those and not every process on the Mac: the ones
// that name the run's folder, this user's that lost their parent (launchd's now) and started since the
// run did, and everything under either.
function mayBeLeft(root: string, since: Date): number[] {
  const table = processTable();
  const uid = process.getuid?.();
  // `lstart` has whole seconds.
  const from = Math.floor(since.getTime() / 1000) * 1000;
  const picked = new Set(
    table
      .filter(
        (row) =>
          row.command.includes(E2E_DIR) ||
          row.command.includes(root) ||
          (row.ppid === 1 && row.uid === uid && row.startedAt.getTime() >= from),
      )
      .map((row) => row.pid),
  );
  // A set's iteration reaches what is added during it, so this takes in every descendant.
  for (const parent of picked) {
    for (const row of table) if (row.ppid === parent) picked.add(row.pid);
  }
  return [...picked];
}

function fromLsof(root: string, pids: readonly number[]): string[] {
  // lsof given no pid would read every process.
  if (pids.length === 0) return [];
  let out: string;
  try {
    out = execFileSync(
      '/usr/sbin/lsof',
      ['-a', '-p', pids.join(','), '-d', 'cwd', '-w', '-b', '-n', '-P', '-Fpcn'],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    );
  } catch (error) {
    // lsof exits 1 when a process is unreadable or has ended, while still listing the rest.
    const stdout = (error as { readonly stdout?: unknown }).stdout; // a child's own output
    if (typeof stdout !== 'string') throw error;
    out = stdout;
  }
  const found: string[] = [];
  let pid = '';
  let command = '';
  for (const line of out.split('\n')) {
    const field = line[0];
    const value = line.slice(1);
    if (field === 'p') pid = value;
    else if (field === 'c') command = value;
    else if (field === 'n' && value.startsWith(root)) found.push(`${pid} ${command} ${value}`);
  }
  return found;
}
