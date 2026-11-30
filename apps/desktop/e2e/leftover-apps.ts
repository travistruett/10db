import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { E2E_DIR } from './paths';

// After a run, no process may still have its working directory in the run's folder: a pass's copy runs
// its app there, and the daemon stops every app it started when it ends.
export function leftoverApps(): string[] {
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
  // lsof prints real paths; the temp dir is a symlink on macOS.
  const root = realpathSync(E2E_DIR);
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
