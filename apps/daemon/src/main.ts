import { AgentCopyState, AgentSkillTool } from '@10db/contracts';
import { join } from 'node:path';
import type { SystemCheckDto } from '@10db/contracts';
import { SchemaMismatchError } from '@10db/db';
import { RestoreRefused } from './backups';
import { CATALOGUE_SNAPSHOT_FILE } from './catalogue';
import { systemClock } from './clock';
import {
  AlreadyRunningError,
  aaKeyReaderFromEnv,
  daemonOptionsFromEnv,
  startDaemon,
  STOP_DEADLINE_MS,
  stopWhenGone,
  stopWithin,
  WorktreeRootError,
} from './daemon';
import { recordingFolderOpener } from './pass';
import { EnvError, loadEnv, type DaemonEnv } from './env';
import {
  AA_KEY_ACCOUNT,
  buildNetworkEnv,
  AgentTool,
  captureLoginEnv,
  loginConfigDirOf,
  pinnedToolsRoot,
  probeVersionResult,
  startPinnedTools,
  systemCheck,
  keychainServiceFor,
  systemKeychainFor,
  type LoginEnv,
  type GhLoginProbe,
  type ResolvedTools,
  type RunningAgentTools,
} from './environment';
import type { Logger } from './log';
import { isOutboundTransportError } from './outbound';
import {
  resolveAgentSkillDir,
  resolveDataDir,
  resolveHarnessDir,
  resolveMigrationsDir,
  resolveRestoreGuide,
  resolveServedAppDir,
  resolveSqliteBinding,
} from './paths';
import { agentSkillPlacement, appBridge } from './agent-skill';
import { defaultDataDir, readWindowToken, WindowTokenError } from './runtime-files';
import { readBuildInfo } from './self-update';
import {
  claudeCapabilities,
  claudeTakeoverNotes,
  codexCapabilities,
  codexTakeoverNotes,
  codexLoginStatus,
  connectorProbeRoot,
  createClaudeAdapter,
  createCodexAdapter,
  createPinnedAdapter,
  createRoutedAdapter,
  FakeAdapter,
  codexFeaturesDto,
  createCodexFeaturesReader,
  FAKE_CODEX_FEATURES,
  fakeFigmaFetch,
  recordingUrlOpener,
  loadFakeScriptBook,
  scriptedPageDescriptionAnswer,
  scriptedReviewerAnswer,
  scriptedStopAnswer,
  scriptedShapeBehaviour,
  type AdapterSource,
  type AgentAdapter,
} from './sessions';
import { startWatchdog } from './watchdog';

// An unhandled error exits loudly; the supervisor restarts the daemon and recovery runs at startup.
// A failed outbound connection is the exception: a background socket's error (an idle timeout, a
// reset) reaches these handlers with no caller left to tell, and says nothing about the daemon's own
// state, so it is logged and the daemon carries on.
process.on('unhandledRejection', (error) => {
  if (isOutboundTransportError(error)) {
    console.error('10db daemon: outbound transport error, ignored', error);
    return;
  }
  console.error('10db daemon: unhandled rejection', error);
  process.exit(1);
});
process.on('uncaughtException', (error) => {
  if (isOutboundTransportError(error)) {
    console.error('10db daemon: outbound transport error, ignored', error);
    return;
  }
  console.error('10db daemon: uncaught exception', error);
  process.exit(1);
});

// The shell's supervisor stops on 4 instead of restarting into configuration a restart can't fix.
const EXIT_REFUSED_CONFIG = 4;

function refuse(error: EnvError | WorktreeRootError | RestoreRefused): never {
  const help =
    error instanceof RestoreRefused
      ? ` Quit 10db and see “An interrupted restore” in ${resolveRestoreGuide()}.`
      : '';
  console.error(error.message + help);
  process.exit(EXIT_REFUSED_CONFIG);
}

function environment(): DaemonEnv {
  try {
    return loadEnv(process.env);
  } catch (error) {
    if (error instanceof EnvError) refuse(error);
    throw error;
  }
}

const env = environment();
const dataDir = resolveDataDir(env);

// A GUI-launched sidecar inherits a bare PATH; the login shell has the builder's real one. It lives
// only in memory because it can hold secrets. Fake sessions (tests, the E2E, UI work) run no real
// tools, so they keep the inherited environment and never run the builder's shell profile.
const login: LoginEnv = env.TENDB_FAKE_SCRIPTS
  ? {
      vars: Object.fromEntries(
        Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined),
      ),
      source: 'inherited',
      warning: null,
    }
  : await captureLoginEnv({ inherited: process.env });
if (login.warning) console.warn(`10db daemon: ${login.warning}`);

// The daemon's services keep the last answer and ask again only on a recheck.
const check = (resolved: ResolvedTools, ghLogin: GhLoginProbe): Promise<SystemCheckDto> =>
  systemCheck(login, resolved, ghLogin);

// Real sessions run the pinned copies of Claude Code and Codex, fetched into the data dir and checked
// against the recorded checksums; the builder's own installs are never run. Fake sessions run neither.
const agents: RunningAgentTools | null = env.TENDB_FAKE_SCRIPTS
  ? null
  : startPinnedTools({
      dataDir,
      probe: probeVersionResult,
      ...(env.TENDB_CLAUDE_PATH ? { overrides: { claude: env.TENDB_CLAUDE_PATH } } : {}),
    });

/** What an agent's adapter runs on, or why it can't start a session yet. */
function sourceOf(tool: AgentTool): AdapterSource {
  const status = agents?.statuses().find((s) => s.tool === tool);
  if (status?.state === AgentCopyState.Ready && status.path !== null)
    return { ready: true, path: status.path };
  if (status?.state === AgentCopyState.Refused)
    return {
      ready: false,
      message: `${status.problem ?? `${status.label} ${status.running} was refused`}. No session runs on it; Fetch It Again in Settings › Updates or the Inbox removes the copy under ${pinnedToolsRoot(dataDir)} and fetches it again.`,
    };
  return {
    ready: false,
    message: `${status?.label ?? tool} ${status?.pinned ?? ''} is still being downloaded and checked; sessions start once it is ready.`,
  };
}

/** What an agent's adapter runs on once its copy has been fetched and checked, or refused. */
async function settledSourceOf(tool: AgentSkillTool): Promise<AdapterSource> {
  await agents?.settled();
  switch (tool) {
    case AgentSkillTool.ClaudeCode:
      return sourceOf(AgentTool.Claude);
    case AgentSkillTool.Codex:
      return sourceOf(AgentTool.Codex);
  }
}

function chooseAdapter(): AgentAdapter | ((logger: Logger) => AgentAdapter) {
  if (env.TENDB_FAKE_SCRIPTS) {
    const fake = new FakeAdapter(loadFakeScriptBook(env.TENDB_FAKE_SCRIPTS));
    // A Shape conversation on the fake answers deterministically, so the e2e can drive it.
    fake.shapeBehaviour = scriptedShapeBehaviour();
    // A watchpoint reviewer, a signed-off page's description and why a run stopped answer as scripted on the
    // fake; every other question is left unanswered.
    const unanswered = fake.answer;
    fake.answer = (ask) => {
      const scripted =
        scriptedReviewerAnswer(ask.prompt) ??
        scriptedPageDescriptionAnswer(ask.prompt) ??
        scriptedStopAnswer(ask.prompt);
      return scripted === null ? unanswered(ask) : Promise.resolve(scripted);
    };
    return fake;
  }
  // Through the daemon's own logger: one shared daemon.log, which the live acceptance checks read.
  return (logger) =>
    createRoutedAdapter({
      claude: createPinnedAdapter(
        () => sourceOf(AgentTool.Claude),
        (claudePath) => adapterOn(AgentTool.Claude, claudePath, logger),
        (account, model) => claudeCapabilities(account.kind, model),
        claudeTakeoverNotes,
        (path, end) => agents?.sessionEnded(AgentTool.Claude, path, end),
      ),
      codex: createPinnedAdapter(
        () => sourceOf(AgentTool.Codex),
        (codexPath) => adapterOn(AgentTool.Codex, codexPath, logger),
        (account) => codexCapabilities(account.kind),
        codexTakeoverNotes,
        (path, end) => agents?.sessionEnded(AgentTool.Codex, path, end),
      ),
    });
}

/** The adapter that runs the agent CLI copy at `path`: what sessions use, and what a newer release is tried on. */
function adapterOn(tool: AgentTool, path: string, logger: Logger): AgentAdapter {
  switch (tool) {
    case AgentTool.Claude:
      return createClaudeAdapter({
        claudePath: path,
        pluginDir: resolveHarnessDir(),
        logger: logger.child({ component: 'claude' }),
        loginConfigDir: () => loginConfigDirOf(login.vars),
        connectorProbeRoot: connectorProbeRoot(dataDir),
        ...(env.TENDB_LANE_TRANSCRIPT_DAYS === undefined
          ? {}
          : { transcriptDays: env.TENDB_LANE_TRANSCRIPT_DAYS }),
      });
    case AgentTool.Codex:
      return createCodexAdapter({
        codexPath: path,
        logger: logger.child({ component: 'codex' }),
        signInCheck: (sessionEnv) => codexLoginStatus(path, sessionEnv),
      });
  }
}

// The shell holds our stdin open; EOF means it is gone. While starting nothing is serving, so leave at once rather
// than hold daemon.lock with no daemon.json for every later daemon. EOF is seen only while start-up waits on I/O (a
// child process, the backup copy); the migration itself runs synchronously, so it never ends part-way here.
const shellLeftDuringStart = (): void => {
  console.error('10db daemon: the shell left during start-up; exiting');
  process.exit(1);
};
if (env.TENDB_PARENT_STDIN === '1') process.stdin.once('end', shellLeftDuringStart);

/** How long the shell, which writes the window's token as it spawns the daemon, may take to do so. */
const WINDOW_TOKEN_DEADLINE_MS = 10_000;

/** The window's token as the shell handed it over, or null when this daemon makes its own. */
async function handedWindowToken(): Promise<string | null> {
  if (env.TENDB_WINDOW_TOKEN_STDIN !== '1') return null;
  try {
    return await readWindowToken(process.stdin, WINDOW_TOKEN_DEADLINE_MS);
  } catch (error) {
    if (!(error instanceof WindowTokenError)) throw error;
    console.error(`10db daemon: ${error.message}; exiting`);
    process.exit(1);
  }
}

// Asked for before stdin flows: a line that comes while nobody listens is lost.
const windowTokenRead = handedWindowToken();
if (env.TENDB_PARENT_STDIN === '1') process.stdin.resume();
const windowToken = await windowTokenRead;

try {
  const sqliteBinding = resolveSqliteBinding(env);
  // Only a bundle has build-info.json (scripts/build.ts); a run from source shows no commit.
  const build = readBuildInfo(import.meta.dirname);
  // The builder's real secrets belong to the installed app; every other run keeps its own items apart.
  const keychain = systemKeychainFor(
    keychainServiceFor({ bundled: build !== null, dataDir, defaultDataDir: defaultDataDir() }),
  );
  // Only the installed app has a bridge to name in the builder's Claude Code and Codex settings.
  const bridge =
    build === null || agents === null ? null : appBridge(process.execPath, import.meta.dirname);
  const daemon = await startDaemon({
    ...(build ? { build } : {}),
    ...daemonOptionsFromEnv(env, build !== null),
    ...(windowToken === null ? {} : { uiToken: windowToken, uiTokenHandedOver: true }),
    dataDir,
    adapter: chooseAdapter(),
    // With the fake adapter, Figma answers as it did when the round trip was first run: no network.
    ...(env.TENDB_FAKE_SCRIPTS ? { figmaFetch: fakeFigmaFetch } : {}),
    // A sent mock-up's frame is written to a file the e2e reads, in place of opening a browser.
    ...(env.TENDB_FAKE_SCRIPTS
      ? { openUrl: recordingUrlOpener(join(dataDir, 'figma-open.log')) }
      : {}),
    // Nor does Open in Editor launch an app: its opens are written to a file the e2e reads.
    ...(env.TENDB_FAKE_SCRIPTS
      ? { folderOpener: recordingFolderOpener(join(dataDir, 'open-in-editor.log')) }
      : {}),
    migrationsDir: resolveMigrationsDir(),
    appDir: resolveServedAppDir(),
    harnessDir: resolveHarnessDir(),
    agentSkill: agentSkillPlacement(resolveAgentSkillDir(), dataDir, defaultDataDir()),
    ...(bridge === null ? {} : { agentServers: { bridge, cliOf: settledSourceOf } }),
    // Read when no catalogue is stored: the file the environment names, else the release's own.
    catalogueSnapshot:
      env.TENDB_CATALOGUE_SNAPSHOT ?? join(import.meta.dirname, CATALOGUE_SNAPSHOT_FILE),
    aaKey: aaKeyReaderFromEnv(env, () => keychain.read(AA_KEY_ACCOUNT)),
    loginEnv: login.vars,
    keychain,
    systemCheck: check,
    // With the fake adapter no Codex is installed, so Settings lists a fixed few features.
    codexFeatures: env.TENDB_FAKE_SCRIPTS
      ? () => Promise.resolve(codexFeaturesDto(FAKE_CODEX_FEATURES))
      : createCodexFeaturesReader(
          () => sourceOf(AgentTool.Codex),
          join(dataDir, 'codex-features'),
          login.vars['PATH'],
        ),
    ...(agents ? { agents, agentTrialAdapter: adapterOn } : {}),
    networkEnv: () => buildNetworkEnv(login.vars),
    ...(sqliteBinding ? { sqliteBinding } : {}),
    // Restore restarts 10db by stopping it, which only the shell's supervisor answers with a new start.
    ...(env.TENDB_PARENT_STDIN === '1'
      ? {
          onRestartRequested: () => {
            shutdown();
          },
        }
      : {}),
  });
  console.log(`10db daemon listening on ${daemon.url} (data: ${dataDir})`);
  // Started once the daemon is up, so start-up's own long work (migrations) is never taken for a stall.
  const logsDir = join(dataDir, 'logs');
  const watchdog =
    env.TENDB_WATCHDOG === 'off'
      ? null
      : startWatchdog({ logPath: join(logsDir, 'daemon.log'), sampleDir: logsDir });
  let stopping = false;
  const shutdown = (): void => {
    if (stopping) return;
    stopping = true;
    watchdog?.stop();
    agents?.stop();
    stopWithin(() => daemon.stop(), {
      clock: systemClock,
      deadlineMs: STOP_DEADLINE_MS,
      onStopped: () => process.exit(0),
      onLate: () => {
        console.error(
          `10db daemon: shutdown did not finish within ${String(STOP_DEADLINE_MS / 1000)} s; exiting`,
        );
        process.exit(1);
      },
    });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  // Only a run from source: the installed app's daemon is its shell's to stop, and its folders are the builder's.
  if (build === null) {
    stopWhenGone([import.meta.dirname, dataDir], (gone) => {
      console.error(`10db daemon: ${gone} is gone; stopping`);
      shutdown();
    });
  }
  // Serving now: EOF stops the daemon as if told to.
  if (env.TENDB_PARENT_STDIN === '1') {
    process.stdin.off('end', shellLeftDuringStart);
    process.stdin.once('end', shutdown);
  }
} catch (error) {
  if (error instanceof AlreadyRunningError) {
    console.error(error.message);
    process.exit(2);
  }
  // The shell's supervisor stops on 3 instead of restarting into the same refusal.
  if (error instanceof SchemaMismatchError) {
    console.error(error.message);
    process.exit(3);
  }
  if (error instanceof WorktreeRootError || error instanceof RestoreRefused) refuse(error);
  throw error;
}
