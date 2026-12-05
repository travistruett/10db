import { spawnSync } from 'node:child_process';
import { leftoverApps } from './leftover-apps';
import { E2E_DIR } from './paths';

// Runs Playwright with the caller's arguments, then fails the run if a pass's app outlived the daemon.
const startedAt = new Date();
const run = spawnSync(
  'playwright',
  ['test', '-c', 'e2e/playwright.config.ts', ...process.argv.slice(2)],
  { stdio: 'inherit' },
);
const left = leftoverApps(startedAt);
if (left.length > 0) {
  console.error(`Processes left running in ${E2E_DIR} after the run:\n${left.join('\n')}`);
  process.exit(1);
}
process.exit(run.status ?? 1);
