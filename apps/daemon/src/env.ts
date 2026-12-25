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

// `apps/daemon/.env.example` describes each variable; a comment here is for one that file does not list.
const DaemonEnv = z.object({
  TENDB_DATA_DIR: z.string().min(1).optional(),
  TENDB_PORT: z.coerce.number().int().min(0).max(65535).default(4317),
  TENDB_LOG_LEVEL: z.enum(LogLevel).default(LogLevel.Info),
  TENDB_SQLITE_BINDING: z.string().min(1).optional(),
  TENDB_FAKE_SCRIPTS: z.string().min(1).optional(),
  TENDB_DEV_UI_TOKEN: z.string().min(32).optional(),
  // Not port 80: a browser leaves the default port out of `Origin`, so it would never match.
  TENDB_DEV_UI_ORIGIN: z
    .string()
    .regex(/^http:\/\/(localhost|127\.0\.0\.1|\[::1\]):[1-9]\d{0,4}$/)
    .refine((origin) => {
      const port = Number(origin.slice(origin.lastIndexOf(':') + 1));
      return port <= 65535 && port !== 80;
    })
    .optional(),
  TENDB_CLAUDE_PATH: z.string().startsWith('/').optional(),
  TENDB_WORKTREE_ROOT: z.string().startsWith('/').optional(),
  TENDB_GATE_SLOTS: z.coerce.number().int().min(1).max(GATE_SLOTS_MAX).optional(),
  // Set by the lane-pipeline eval runner: the days Claude Code keeps each lane's transcript, set inline
  // over the builder's own cleanupPeriodDays so a run's transcripts are still there for its report.
  TENDB_LANE_TRANSCRIPT_DAYS: z.coerce.number().int().min(1).max(3650).optional(),
  // How a lane's brief carries its Plan and knowledge: `full` pastes them, `index` names them and points
  // to the tools that read them. Absent is `full`; the lane-pipeline eval sets it to compare the two.
  TENDB_LANE_BRIEF: z.enum(LaneBrief).optional(),
  TENDB_PARENT_STDIN: z.enum(['0', '1']).optional(),
  TENDB_WINDOW_TOKEN_STDIN: z.enum(['0', '1']).optional(),
  TENDB_WATCHDOG: z.enum(['on', 'off']).optional(),
  TENDB_BENCHMARKS: z.enum(['on', 'off']).optional(),
  TENDB_CATALOGUE: z.enum(['on', 'off']).optional(),
  TENDB_CATALOGUE_SNAPSHOT: z.string().startsWith('/').optional(),
  TENDB_JUDGE: z.enum(['on', 'off']).optional(),
  TENDB_SLACK: z.enum(['on', 'off']).optional(),
  TENDB_TAILSCALE: z.enum(['on', 'off']).optional(),
  TENDB_TAILSCALE_CLI: z.string().startsWith('/').optional(),
  TENDB_GH_PATH: z.string().startsWith('/').optional(),
  // Dev only: the Slack Web API's address, in place of https://slack.com/api, for the fake Slack that
  // `TENDB_FAKE_SLACK=on pnpm dev:window` starts (scripts/fake-slack.mjs).
  TENDB_SLACK_API: z.url().optional(),
  // `off` keeps the daemon from reading free disk, so low disk on a CI runner or in a container never
  // holds new lanes. The installed app reads it.
  TENDB_DISK: z.enum(['on', 'off']).optional(),
  // `off` keeps the daemon from reading the machine's load average, so a busy CI runner or a builder's
  // Mac under other work never holds a throwaway daemon's lanes and gates. The installed app reads it.
  TENDB_LOAD: z.enum(['on', 'off']).optional(),
  TENDB_MONITORS: z.enum(['on', 'off']).optional(),
  TENDB_LANE_BROWSER: z.enum(['on', 'off']).optional(),
  TENDB_LIVE_CLAUDE: z.enum(['0', '1']).optional(),
  TENDB_LIVE_BEDROCK: z.enum(['0', '1']).optional(),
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
  TENDB_LIVE_OAUTH_SERVER: z.string().min(1).optional(),
  TENDB_LIVE_REPORT: z.string().min(1).optional(),
  TENDB_LIVE_CODEX: z.enum(['0', '1']).optional(),
  TENDB_LIVE_BROWSER: z.enum(['0', '1']).optional(),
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
