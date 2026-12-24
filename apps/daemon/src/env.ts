import { z } from 'zod';
import { GATE_SLOTS_MAX } from '@10db/contracts';
import { LaneBrief } from './briefing';

export const LogLevel = {
  Fatal: 'fatal',
  Error: 'error',
  Warn: 'warn',
  Info: 'info',
  Debug: 'debug',
  Trace: 'trace',
} as const;
export type LogLevel = (typeof LogLevel)[keyof typeof LogLevel];

const DaemonEnv = z.object({
  TENDB_DATA_DIR: z.string().min(1).optional(),
  TENDB_PORT: z.coerce.number().int().min(0).max(65535).default(4317),
  TENDB_LOG_LEVEL: z.enum(LogLevel).default(LogLevel.Info),
  TENDB_SQLITE_BINDING: z.string().min(1).optional(),
  TENDB_FAKE_SCRIPTS: z.string().min(1).optional(),
  // Development and Playwright only: a fixed UI bearer token instead of a random one per start.
  TENDB_DEV_UI_TOKEN: z.string().min(32).optional(),
  // The one browser origin the API accepts beside the Tauri webview's, opted in by hand: a Vite dev UI,
  // over a throwaway daemon or the installed app's. Exactly `http://<loopback host>:<port>`, the form a
  // browser sends in `Origin`: localhost, 127.0.0.1 or [::1], a port from 1 to 65535, nothing after it.
  // Not port 80: a browser leaves the default port out of `Origin`, so it would never match.
  TENDB_DEV_UI_ORIGIN: z
    .string()
    .regex(/^http:\/\/(localhost|127\.0\.0\.1|\[::1\]):[1-9]\d{0,4}$/)
    .refine((origin) => {
      const port = Number(origin.slice(origin.lastIndexOf(':') + 1));
      return port <= 65535 && port !== 80;
    })
    .optional(),
  // Absolute path to a claude binary run in place of 10db's pinned Claude Code (tests, dev), unchecked.
  TENDB_CLAUDE_PATH: z.string().startsWith('/').optional(),
  // Where worktrees are made for worktree-mode projects. Absolute: `~` is not expanded.
  TENDB_WORKTREE_ROOT: z.string().startsWith('/').optional(),
  // How many gates (a lane's verify gate, a batch's ship gate) run at once on this machine; the rest
  // wait their turn. Each gate is a whole test suite, so more than one at a time overloads a Mac.
  TENDB_GATE_SLOTS: z.coerce.number().int().min(1).max(GATE_SLOTS_MAX).optional(),
  // Set by the lane-pipeline eval runner: the days Claude Code keeps each lane's transcript, set inline
  // over the builder's own cleanupPeriodDays so a run's transcripts are still there for its report.
  TENDB_LANE_TRANSCRIPT_DAYS: z.coerce.number().int().min(1).max(3650).optional(),
  // How a lane's brief carries its Plan and knowledge: `full` pastes them, `index` names them and points
  // to the tools that read them. Absent is `full`; the lane-pipeline eval sets it to compare the two.
  TENDB_LANE_BRIEF: z.enum(LaneBrief).optional(),
  // Set by the desktop shell: the daemon runs its normal shutdown when stdin reaches EOF, which is how
  // it learns the shell died without a clean Quit.
  TENDB_PARENT_STDIN: z.enum(['0', '1']).optional(),
  // `off` keeps the daemon from watching its own main thread, which otherwise kills the process after
  // 15 s without a beat so the supervisor starts it again. Set it to stop at a debugger breakpoint.
  TENDB_WATCHDOG: z.enum(['on', 'off']).optional(),
  // `off` keeps the daemon from reading the Artificial Analysis key and from syncing benchmarks. Set
  // for every daemon that is not the installed app (e2e, live acceptance, `pnpm dev`): the free
  // quota is shared, and a throwaway daemon with no earlier sync would spend it.
  TENDB_BENCHMARKS: z.enum(['on', 'off']).optional(),
  // `off` keeps the daemon from fetching the model catalogue from models.dev; the stored copy and the
  // release's snapshot are still read. Set for every daemon that is not the installed app and not
  // `pnpm dev`, which keeps real data on purpose.
  TENDB_CATALOGUE: z.enum(['on', 'off']).optional(),
  // The file the model catalogue is read from when none is stored, instead of the one the release bundles.
  // A throwaway daemon that fetches nothing points it at a catalogue file so it still has model profiles.
  TENDB_CATALOGUE_SNAPSHOT: z.string().startsWith('/').optional(),
  // `off` keeps the daemon from reading an OpenRouter account's key and from calling OpenRouter: every decision
  // keeps today's rule. Set for every daemon that is not the installed app, as TENDB_BENCHMARKS is.
  TENDB_JUDGE: z.enum(['on', 'off']).optional(),
  // `off` keeps the daemon from reading the Slack bot token and from calling Slack: no question is sent
  // and no reply is read. Set for every daemon that is not the installed app, as TENDB_JUDGE is, so a
  // throwaway daemon never messages a real person.
  TENDB_SLACK: z.enum(['on', 'off']).optional(),
  // `off` keeps the daemon from finding or running the Tailscale CLI, so a throwaway daemon on a Mac that has
  // Tailscale never shares or reads it. Set for every daemon that is not the installed app, as TENDB_SLACK is.
  TENDB_TAILSCALE: z.enum(['on', 'off']).optional(),
  // The Tailscale CLI to run, in place of the search for the installed app's and Homebrew's. For a CLI in an
  // unusual place, and for the e2e's fake one. `TENDB_TAILSCALE=off` still wins.
  TENDB_TAILSCALE_CLI: z.string().startsWith('/').optional(),
  // The gh to run, in place of the search of /opt/homebrew/bin, /usr/local/bin and /usr/bin. For a gh in an
  // unusual place, and for the e2e's stand-in. Read once at start, from the daemon's own environment only.
  TENDB_GH_PATH: z.string().startsWith('/').optional(),
  // The folder to read the builder's principles from until Settings names one, in place of
  // `~/Projects/agent-os`. A throwaway daemon names a folder of its own, so it never reads the builder's.
  TENDB_AGENT_OS_FOLDER: z.string().startsWith('/').optional(),
  // Dev only: the Slack Web API's address, in place of https://slack.com/api, for the fake Slack that
  // `TENDB_FAKE_SLACK=on pnpm dev:window` starts (scripts/fake-slack.mjs).
  TENDB_SLACK_API: z.url().optional(),
  // `off` keeps the daemon from reading free disk, so low disk on a CI runner or in a container never
  // holds new lanes. The installed app reads it.
  TENDB_DISK: z.enum(['on', 'off']).optional(),
  // `off` keeps the daemon from reading the machine's load average, so a busy CI runner or a builder's
  // Mac under other work never holds a throwaway daemon's lanes and gates. The installed app reads it.
  TENDB_LOAD: z.enum(['on', 'off']).optional(),
  // The monitors that read the whole Mac: the load guard, the free disk and memory holds, the file-event probe,
  // the look at macOS's file-change service and the hand-made worktree look. Unset, only the bundled daemon (the installed app's) runs them; `on` runs
  // them in a daemon from source, `off` keeps them from any daemon. TENDB_DISK and TENDB_LOAD narrow them.
  TENDB_MONITORS: z.enum(['on', 'off']).optional(),
  // `off` gives lanes no browser tools and fetches no browser for them. The installed app's daemon turns it on.
  TENDB_LANE_BROWSER: z.enum(['on', 'off']).optional(),
  // Test only: runs claude-adapter.live.test.ts against the real claude on the builder's subscription.
  TENDB_LIVE_CLAUDE: z.enum(['0', '1']).optional(),
  // Test only: with TENDB_LIVE_CLAUDE, runs auto-mode.live.test.ts's Bedrock rows too.
  TENDB_LIVE_BEDROCK: z.enum(['0', '1']).optional(),
  // Test only: with TENDB_LIVE_CLAUDE, runs the API-key row of lane-sandbox.live.test.ts's OAuth MCP rows, and
  // claude-adapter.live.test.ts on a keyed account, on the key in ANTHROPIC_API_KEY. A key never goes in a
  // session or a file.
  TENDB_LIVE_API_KEY: z.enum(['0', '1']).optional(),
  // Test only: the npm release claude-adapter.live.test.ts and codex.live.test.ts run on in place of the pin,
  // fetched and checked against the registry's checksum. CI's agent-cli-check workflow sets them to try a
  // release before the daemon adopts it.
  TENDB_LIVE_RELEASE_CLAUDE: z
    .string()
    .regex(/^\d+\.\d+\.\d+$/)
    .optional(),
  TENDB_LIVE_RELEASE_CODEX: z
    .string()
    .regex(/^\d+\.\d+\.\d+$/)
    .optional(),
  // Test only: the builder's signed-in OAuth MCP server the live OAuth rows connect: `<name>` (Linear's server
  // under that name) or `<name>=<https url>`.
  TENDB_LIVE_OAUTH_SERVER: z.string().min(1).optional(),
  // Test only: a file the live tests (auto-mode, lane-sandbox, eval-reach) append each row's observations to.
  TENDB_LIVE_REPORT: z.string().min(1).optional(),
  // Test only: runs codex.live.test.ts against the real codex on a local fake model, signed in to nothing.
  TENDB_LIVE_CODEX: z.enum(['0', '1']).optional(),
  // Test only: runs browser.live.test.ts on the pinned Chromium, against loopback servers of its own.
  TENDB_LIVE_BROWSER: z.enum(['0', '1']).optional(),
  // Test only: the address of a deployed review router that review-road.live.test.ts connects to, with
  // TENDB_LIVE_REVIEW_SETUP_KEY, its setup key. The test keeps its secrets in memory, never the Keychain.
  TENDB_LIVE_REVIEW_ROUTER: z.url().optional(),
  TENDB_LIVE_REVIEW_SETUP_KEY: z.string().min(1).max(200).optional(),
  // Test only: the builder's Ampsio checkout that eval-reach.live.test.ts clones and probes on Docker Desktop.
  TENDB_LIVE_EVAL_COMPOSE: z.string().startsWith('/').optional(),
  // Test only: with TENDB_LIVE_EVAL_COMPOSE, the builder's own OpenRouter key the spike's key rows call on. The
  // test keeps it in memory, never in a file, the Keychain or its output.
  TENDB_LIVE_OPENROUTER_KEY: z.string().min(1).max(200).optional(),
});
export type DaemonEnv = z.infer<typeof DaemonEnv>;

/** Invalid configuration. Lists variable names and problem codes only, never values. */
export class EnvError extends Error {
  override readonly name = 'EnvError';
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(`Invalid environment: ${issues.join('; ')}`);
    this.issues = issues;
  }
}

/**
 * What to do about a refused variable, where the fix is not obvious from its name. A bad
 * `TENDB_DEV_UI_ORIGIN` stops the installed app's daemon, and `pnpm dev:factory:enable` is how it got there.
 */
const REMEDIES: Readonly<Partial<Record<string, string>>> = {
  TENDB_DEV_UI_ORIGIN:
    'if pnpm dev:factory:enable or launchctl set it, run pnpm dev:factory:disable, then quit and reopen 10db',
};

/**
 * The data dir alone. A client starts the builder bridge with its own environment, so the bridge
 * must not refuse to start over a daemon variable it never uses; `VAR=` means unset here too.
 */
export function loadDataDirEnv(
  source: Readonly<Record<string, string | undefined>>,
): string | undefined {
  const value = source['TENDB_DATA_DIR'];
  const parsed = DaemonEnv.shape.TENDB_DATA_DIR.safeParse(value === '' ? undefined : value);
  if (!parsed.success) throw new EnvError(['TENDB_DATA_DIR: invalid']);
  return parsed.data;
}

/** The only module in the daemon that parses environment variables; main passes `process.env`. */
export function loadEnv(source: Readonly<Record<string, string | undefined>>): DaemonEnv {
  // `VAR=` means unset: coercion would turn an empty port into 0 and fail an empty data dir.
  const present = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== ''));
  const parsed = DaemonEnv.safeParse(present);
  if (!parsed.success) {
    throw new EnvError(
      parsed.error.issues.map((issue) => {
        const name = issue.path.join('.');
        const remedy = REMEDIES[name];
        return remedy ? `${name}: ${issue.code} (${remedy})` : `${name}: ${issue.code}`;
      }),
    );
  }
  return parsed.data;
}
