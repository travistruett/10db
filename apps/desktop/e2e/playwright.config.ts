import { resolve } from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { e2eFileSelection } from './file-groups';
import {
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
        command: 'pnpm --filter @10db/daemon exec tsx src/main.ts',
        url: `${daemonUrl}/health`,
        reuseExistingServer: false,
        timeout: 60_000,
        stdout: 'pipe',
        stderr: 'pipe',
        // SIGTERM lets the daemon run its shutdown, which stops a gate's process group.
        gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
        env: {
          // Playwright merges the caller's environment in; blank values are dropped by the daemon's env
          // parser, so nothing from the caller's shell reaches the E2E daemon.
          TENDB_PARENT_STDIN: '',
          TENDB_SQLITE_BINDING: '',
          TENDB_CLAUDE_PATH: '',
          TENDB_LIVE_BROWSER: '',
          TENDB_LIVE_CLAUDE: '',
          TENDB_LIVE_CODEX: '',
          // Each gate starts a daemon with a fresh data dir; it must not spend the shared AA quota.
          TENDB_BENCHMARKS: 'off',
          // The catalogue is fetched from models.dev only by the installed app and `pnpm dev`.
          TENDB_CATALOGUE: 'off',
          // It still builds its model profiles, from the daemon's fixture catalogue.
          TENDB_CATALOGUE_SNAPSHOT: resolve(DESKTOP_DIR, '../daemon/test/fixtures/catalogue.json'),
          // No decision may call OpenRouter from a throwaway daemon.
          TENDB_JUDGE: 'off',
          // No question may reach a real person from a throwaway daemon.
          TENDB_SLACK: 'off',
          // No test may find, or change, the builder's own Tailscale from a throwaway daemon: it runs a fake one,
          // which keeps its serve mapping in a file and shares nothing until a spec turns sharing on.
          // Blank, so a caller's shell can't turn the fake off with `TENDB_TAILSCALE=off`.
          TENDB_TAILSCALE: '',
          TENDB_TAILSCALE_CLI: resolve(DESKTOP_DIR, 'e2e/fake-tailscale.mjs'),
          // Each daemon's fake keeps its own serve mapping, so one worker's sharing never shows in another's.
          E2E_FAKE_TAILSCALE_STATE: resolve(dir, 'fake-tailscale-serve.json'),
          // None of the monitors that read the whole machine. A CI runner has little free disk, and a Mac running
          // other lanes sits above twice its cores for minutes: either would start no lane, gate or pass for the
          // rest of the run. Set here, so a caller's shell can't turn them on.
          TENDB_MONITORS: 'off',
          TENDB_DATA_DIR: resolve(dir, 'data'),
          // Its pass copies, and the apps run in them, stay beside the data dir in the run's own folder (the daemon
          // refuses a root inside it), never under the builder's ~/.10db/worktrees.
          TENDB_WORKTREE_ROOT: resolve(dir, 'worktrees'),
          // Never the builder's own principles: a folder of the run's, empty until a spec names another.
          TENDB_AGENT_OS_FOLDER: resolve(dir, 'agent-os'),
          TENDB_PORT: String(ports.daemon),
          TENDB_FAKE_SCRIPTS: book,
          TENDB_DEV_UI_TOKEN: E2E_TOKEN,
          TENDB_DEV_UI_ORIGIN: uiUrl,
          TENDB_LOG_LEVEL: 'warn',
        },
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
