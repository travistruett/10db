import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { SEED_BUNDLE_DIR } from './paths';

/**
 * Runs one seed script (`apps/daemon/scripts/seed-<name>.ts`) as prepare.ts bundled it, with plain node: no
 * tsx, no pnpm, and none of tsx's compile of the daemon's modules at each start. `target` is the database
 * file (or, for a seed that writes a folder, the data folder) of the idle daemon; `json` is the seed's
 * input. Throws when the seed fails; returns what it printed.
 */
export function runSeed(name: string, target: string, json: string): string {
  return execFileSync(
    process.execPath,
    [join(SEED_BUNDLE_DIR, 'bin', `${name}.mjs`), target, json],
    {
      stdio: ['ignore', 'pipe', 'inherit'],
      encoding: 'utf8',
    },
  );
}
