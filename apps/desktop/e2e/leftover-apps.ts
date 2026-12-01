import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import { E2E_DIR } from './paths';

// After a run, no process may still have its working directory in the run's folder: a pass's copy runs
// its app there, and the daemon stops every app it started when it ends.
export function leftoverApps(): string[] {
  // lsof prints real paths; the temp dir is a symlink on macOS.
  const root = realpathSync(E2E_DIR);
  return process.platform === 'linux' ? fromProc(root) : fromLsof(root);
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

function fromLsof(root: string): string[] {
  let out: string;
  try {
    out = execFileSync('lsof', ['-d', 'cwd', '-Fpcn'], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch (error) {
    // lsof exits 1 when some processes are unreadable, while still listing the rest.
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
