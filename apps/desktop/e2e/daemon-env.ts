import { resolve } from 'node:path';
import { DESKTOP_DIR, E2E_TOKEN } from './paths';

/**
 * The environment of an e2e daemon: a worker's, and the one prepare.ts starts once to migrate the template
 * data folder, so the two cannot drift. `dir` is the folder the daemon's worktrees, principles folder and
 * fake-Tailscale state live in; `dataDir` is its own data folder, kept apart from them.
 */
export function daemonEnv(
  dir: string,
  dataDir: string,
  daemonPort: number,
  uiUrl: string,
  book: string,
): Record<string, string> {
  return {
    // Playwright merges the caller's environment in; blank values are dropped by the daemon's env
    // parser, so nothing from the caller's shell reaches the E2E daemon.
    TENDB_PARENT_STDIN: '',
    // Blank: the bundle finds the addon, migrations and harness beside itself.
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
    // No test may reach GitHub from a throwaway daemon: its gh is a stand-in that keeps one pull request in a
    // file, and a global git config (written only by the spec that needs it) can point a github.com origin
    // at a local bare repository.
    TENDB_GH_PATH: resolve(DESKTOP_DIR, 'e2e/fake-gh.mjs'),
    E2E_FAKE_GH_STATE: resolve(dir, 'fake-gh.json'),
    GIT_CONFIG_GLOBAL: resolve(dir, 'gitconfig'),
    // Only the daemon's fetches and pushes use it: a github.com origin reaches the local bare repository
    // through it, while the daemon's local reads of origin's URL (the pin) still see github.com.
    GIT_SSH_COMMAND: `node ${resolve(DESKTOP_DIR, 'e2e/fake-ssh.mjs')}`,
    // None of the monitors that read the whole machine. A CI runner has little free disk, and a Mac running
    // other lanes sits above twice its cores for minutes: either would start no lane, gate or pass for the
    // rest of the run. Set here, so a caller's shell can't turn them on.
    TENDB_MONITORS: 'off',
    TENDB_DATA_DIR: dataDir,
    // Its pass copies, and the apps run in them, stay beside the data dir in the run's own folder (the daemon
    // refuses a root inside it), never under the builder's ~/.10db/worktrees.
    TENDB_WORKTREE_ROOT: resolve(dir, 'worktrees'),
    // Never the builder's own principles: a folder of the run's, empty until a spec names another.
    TENDB_AGENT_OS_FOLDER: resolve(dir, 'agent-os'),
    TENDB_PORT: String(daemonPort),
    TENDB_FAKE_SCRIPTS: book,
    TENDB_DEV_UI_TOKEN: E2E_TOKEN,
    TENDB_DEV_UI_ORIGIN: uiUrl,
    TENDB_LOG_LEVEL: 'warn',
  };
}
