import { readdirSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { e2eFileSelection } from './file-groups';
import { DESKTOP_DIR, E2E_TOKEN, E2E_WORKERS, UI_BUILD_DIR, WORKER_INDEX } from './paths';
import { e2eWorkerPorts } from './ports';

const workerPorts = await e2eWorkerPorts(process.env, E2E_WORKERS);
// A worker's page opens its own worker's UI; the runner, which runs no test, reads the first.
const ownUiPort = workerPorts[WORKER_INDEX]?.ui ?? 0;

// Playwright's runner stops its web servers on SIGINT and dies of SIGTERM with them still running, since each
// leads its own process group. `timeout` sends SIGTERM, so the runner takes it as SIGINT. Workers have an index.
if (process.env['TEST_WORKER_INDEX'] === undefined && process.listenerCount('SIGTERM') === 0) {
  process.once('SIGTERM', () => process.kill(process.pid, 'SIGINT'));
}

const SPEC_SUFFIX = '.spec.ts';
const selection = e2eFileSelection(process.env);

/** Whether the selection (`testMatch` is a glob string for every spec, else a RegExp on the absolute path) takes a file. */
function selected(file: string): boolean {
  const path = resolve(import.meta.dirname, file);
  const matched = typeof selection.testMatch === 'string' || selection.testMatch.test(path);
  const ignored = Array.isArray(selection.testIgnore) ? false : selection.testIgnore.test(path);
  return matched && !ignored;
}

// One project per spec file. A Playwright worker belongs to one project and is never reused by another,
// so each file runs on a worker of its own, and `routed-test.ts` starts a daemon for that worker from the
// templates. The config loads again inside every worker, so this reads the folder and does nothing else.
const specNames = readdirSync(import.meta.dirname)
  .filter((file) => file.endsWith(SPEC_SUFFIX) && selected(file))
  .map((file) => basename(file, SPEC_SUFFIX))
  .sort();

export default defineConfig({
  testDir: '.',
  fullyParallel: false,
  workers: E2E_WORKERS,
  // One retry on CI only: each spec file has its own daemon, so a retried test starts clean. A test that
  // passes only on retry is listed in the pull request's test report and is still fixed at its cause.
  retries: process.env['CI'] ? 1 : 0,
  forbidOnly: true,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  // On CI the json report feeds scripts/test-report.mjs, which the gate-e2e jobs upload.
  reporter: process.env['CI']
    ? [
        ['list'],
        ['json', { outputFile: resolve(DESKTOP_DIR, 'playwright-report', 'e2e-timings.json') }],
      ]
    : [['list']],
  outputDir: resolve(DESKTOP_DIR, 'test-results'),
  // Reduced motion mounts every dialog at rest, so no click lands on one still sliding in.
  use: {
    baseURL: `http://localhost:${String(ownUiPort)}`,
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    trace: 'retain-on-failure',
  },
  // WebKit, because the shipped app renders in WKWebView.
  projects: specNames.map((name) => ({
    name,
    testMatch: `**/${name}${SPEC_SUFFIX}`,
    use: { ...devices['Desktop Safari'] },
  })),
  // The built UI, one preview server per worker, started here. The daemons are not: each spec file's worker
  // starts its own (`file-daemon.ts`).
  webServer: workerPorts.map((ports) => ({
    // The built UI, not the dev server: nothing is transformed on first load or on each page load. prepare.ts
    // built it once, for every worker; the page asks its preview server where its daemon is, and the server
    // answers with this worker's (vite.config.ts). Development mode, because only a dev build reads a
    // connection that way (resolveConnection); this copy is never shipped. Every worker runs its own
    // preview of the same project, so Vite's one-process-per-project lock is bypassed.
    command: `pnpm vite preview --outDir ${UI_BUILD_DIR} --port ${String(ports.ui)} --strictPort --bypass-lock`,
    cwd: DESKTOP_DIR,
    url: `http://localhost:${String(ports.ui)}`,
    reuseExistingServer: false,
    timeout: 60_000,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
    env: {
      TENDB_E2E_DAEMON_URL: `http://127.0.0.1:${String(ports.daemon)}`,
      TENDB_E2E_DAEMON_TOKEN: E2E_TOKEN,
    },
  })),
});
