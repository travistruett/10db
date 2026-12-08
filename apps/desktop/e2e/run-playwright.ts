import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { leftoverApps } from './leftover-apps';
import { DESKTOP_DIR, E2E_DIR } from './paths';

// Runs Playwright with the caller's arguments, then fails the run if a pass's app outlived the daemon.
const startedAt = new Date();
// The run goes through the Mac's heavy slot (low priority, one at a time); inside the gate it already holds it.
const run = spawnSync(
  'bash',
  [
    resolve(DESKTOP_DIR, '../../scripts/heavy-slot.sh'),
    'playwright',
    'test',
    '-c',
    'e2e/playwright.config.ts',
    ...process.argv.slice(2),
  ],
  { stdio: 'inherit' },
);
const left = leftoverApps(startedAt);
if (left.length > 0) {
  console.error(`Processes left running in ${E2E_DIR} after the run:\n${left.join('\n')}`);
  process.exit(1);
}
process.exit(run.status ?? 1);
