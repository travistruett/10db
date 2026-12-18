import { resolve } from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { e2eFileSelection } from './file-groups';
import { daemonEnv } from './daemon-env';
import {
  DAEMON_ENTRY,
  DEFAULT_BOOK,
  DESKTOP_DIR,
  E2E_TOKEN,
  E2E_WORKERS,
  UI_BUILD_DIR,
  WORKER_INDEX,
  workerDir,
} from './paths';
import { e2eWorkerPorts } from './ports';

const workerPorts = await e2eWorkerPorts(process.env, E2E_WORKERS);
// A worker's page opens its own worker's UI; the runner, which runs no test, reads the first.
const ownUiPort = workerPorts[WORKER_INDEX]?.ui ?? 0;
// The red-first run points this at a script book whose session crashes.
const book = process.env['E2E_BOOK'] ?? DEFAULT_BOOK;

export default defineConfig({
  testDir: '.',
  ...e2eFileSelection(process.env),
  fullyParallel: false,
  workers: E2E_WORKERS,
  retries: 0,
  forbidOnly: true,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: [['list']],
  outputDir: resolve(DESKTOP_DIR, 'test-results'),
  // Reduced motion mounts every dialog at rest, so no click lands on one still sliding in.
  use: {
    baseURL: `http://localhost:${String(ownUiPort)}`,
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    trace: 'retain-on-failure',
  },
  // WebKit, because the shipped app renders in WKWebView.
  projects: [{ name: 'webkit', use: { ...devices['Desktop Safari'] } }],
  webServer: workerPorts.flatMap((ports, index) => {
    const daemonUrl = `http://127.0.0.1:${String(ports.daemon)}`;
    const uiUrl = `http://localhost:${String(ports.ui)}`;
    const dir = workerDir(index);
    return [
      {
        // The bundle prepare.ts built, the artifact that ships; it finds its addon, migrations and harness beside itself.
        command: `node "${DAEMON_ENTRY}"`,
        url: `${daemonUrl}/health`,
        reuseExistingServer: false,
        timeout: 60_000,
        stdout: 'pipe',
        stderr: 'pipe',
        // SIGTERM lets the daemon run its shutdown, which stops a gate's process group.
        gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
        env: daemonEnv(dir, resolve(dir, 'data'), ports.daemon, uiUrl, book),
      },
      {
        // The built UI, not the dev server: nothing is transformed on first load or on each page load. prepare.ts
        // built it once, for every worker; the page asks its preview server where its daemon is, and the server
        // answers with this worker's (vite.config.ts). Development mode, because only a dev build reads a
        // connection that way (resolveConnection); this copy is never shipped.
        command: `pnpm vite preview --outDir ${UI_BUILD_DIR} --port ${String(ports.ui)} --strictPort`,
        cwd: DESKTOP_DIR,
        url: uiUrl,
        reuseExistingServer: false,
        timeout: 60_000,
        gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
        env: { TENDB_E2E_DAEMON_URL: daemonUrl, TENDB_E2E_DAEMON_TOKEN: E2E_TOKEN },
      },
    ];
  }),
});
