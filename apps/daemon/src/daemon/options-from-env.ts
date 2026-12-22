import { homedir } from 'node:os';
import { join } from 'node:path';
import type { DaemonEnv } from '../env';
import { outboundFetch } from '../outbound';
import { slackApiAt } from '../slack';
import type { DaemonOptions } from './start';

/** The daemon options the entry point takes from its environment. */
export type EnvDaemonOptions = Pick<
  DaemonOptions,
  | 'port'
  | 'logLevel'
  | 'sandbox'
  | 'uiToken'
  | 'devUiOrigin'
  | 'worktreeRoot'
  | 'agentOsFolder'
  | 'limits'
  | 'judgeOff'
  | 'benchmarksOff'
  | 'openRouterSync'
  | 'shortTitles'
  | 'slack'
  | 'tailscaleOff'
  | 'tailscaleCli'
  | 'ghPath'
  | 'monitors'
  | 'disk'
  | 'load'
  | 'catalogueSync'
  | 'pictures'
  | 'laneBrowser'
  | 'laneBrief'
  | 'reviewRoad'
  | 'fetch'
>;

/**
 * The reader the benchmark sync gets for the Artificial Analysis key. With `TENDB_BENCHMARKS=off` it
 * never calls `read`, so the sync records `no_key` and makes no request.
 */
export function aaKeyReaderFromEnv(env: DaemonEnv, read: () => string | null): () => string | null {
  return env.TENDB_BENCHMARKS === 'off' ? () => null : read;
}

/** Whether this daemon may talk to Slack: the installed app's does, a throwaway daemon sets `TENDB_SLACK=off`. */
export function slackOnFromEnv(env: DaemonEnv): boolean {
  return env.TENDB_SLACK !== 'off';
}

/** The catalogue file to read when none is stored: the one the environment names, else the release's own. */
export function catalogueSnapshotFromEnv(env: DaemonEnv, bundled: string): string {
  return env.TENDB_CATALOGUE_SNAPSHOT ?? bundled;
}

/**
 * Every real lane and gate runs under the sandbox, and nothing in the environment turns it off. Fake
 * sessions (`TENDB_FAKE_SCRIPTS`) run no commands and write nothing a gate runs, so they and their
 * gates run without it.
 *
 * `bundled` is whether this daemon is a build (the installed app's) rather than a run from source. Only
 * it reads the whole Mac unless `TENDB_MONITORS` says otherwise: several lanes and dev daemons share one
 * Mac, and each one reading all of it multiplies that load.
 */
export function daemonOptionsFromEnv(env: DaemonEnv, bundled: boolean): EnvDaemonOptions {
  const monitors = env.TENDB_MONITORS === 'on' || (env.TENDB_MONITORS === undefined && bundled);
  return {
    port: env.TENDB_PORT,
    logLevel: env.TENDB_LOG_LEVEL,
    sandbox: env.TENDB_FAKE_SCRIPTS ? null : {},
    ...(env.TENDB_DEV_UI_TOKEN ? { uiToken: env.TENDB_DEV_UI_TOKEN } : {}),
    ...(env.TENDB_WORKTREE_ROOT ? { worktreeRoot: env.TENDB_WORKTREE_ROOT } : {}),
    ...(env.TENDB_AGENT_OS_FOLDER ? { agentOsFolder: env.TENDB_AGENT_OS_FOLDER } : {}),
    ...(env.TENDB_GATE_SLOTS === undefined ? {} : { limits: { gateSlots: env.TENDB_GATE_SLOTS } }),
    ...(env.TENDB_DEV_UI_ORIGIN ? { devUiOrigin: env.TENDB_DEV_UI_ORIGIN } : {}),
    ...(env.TENDB_JUDGE === 'off' ? { judgeOff: true } : {}),
    ...(env.TENDB_BENCHMARKS === 'off' ? { benchmarksOff: true } : {}),
    openRouterSync: env.TENDB_JUDGE !== 'off' && env.TENDB_BENCHMARKS !== 'off',
    shortTitles: env.TENDB_JUDGE !== 'off',
    slack: slackOnFromEnv(env),
    ...(env.TENDB_TAILSCALE === 'off' ? { tailscaleOff: true } : {}),
    ...(env.TENDB_TAILSCALE_CLI === undefined ? {} : { tailscaleCli: env.TENDB_TAILSCALE_CLI }),
    ...(env.TENDB_GH_PATH === undefined ? {} : { ghPath: env.TENDB_GH_PATH }),
    ...(env.TENDB_SLACK_API === undefined
      ? {}
      : { fetch: slackApiAt(env.TENDB_SLACK_API, outboundFetch) }),
    monitors,
    ...(!monitors || env.TENDB_DISK === 'off' ? {} : { disk: {}, memory: {} }),
    // The guard still samples, and reads an idle machine every time, so nothing is ever held for load.
    // Without `monitors` it is never started, so there is no read to replace.
    ...(monitors && env.TENDB_LOAD === 'off'
      ? { load: { read: () => ({ load: 0, cores: 1 }) } }
      : {}),
    catalogueSync: env.TENDB_CATALOGUE !== 'off',
    pictures: { kind: 'pinned' },
    ...(env.TENDB_LANE_BROWSER === 'off' ? {} : { laneBrowser: { kind: 'pinned' } }),
    ...(env.TENDB_LANE_BRIEF === undefined ? {} : { laneBrief: env.TENDB_LANE_BRIEF }),
    // Beside a data dir the environment names; else in `~/.10db`, since the app's data dir is too long a
    // path for the door's socket.
    reviewRoad: {
      doorDir:
        env.TENDB_DATA_DIR === undefined
          ? join(homedir(), '.10db', 'review-door')
          : join(env.TENDB_DATA_DIR, 'review-door'),
    },
  };
}
