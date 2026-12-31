import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, realpathSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { Provider, type CopyId, type PermissionRuleDto, type ProjectDto } from '@10db/contracts';
import type { Clock } from '../clock';
import { foldPathCase } from '../guard';
import { besideTheWays } from './beside-the-way';
import {
  noCopyName,
  prepareCommandEnv,
  withAppEnv,
  withCopyId,
  withoutTempDirPaths,
  type CopyNameOf,
} from './command-env';
import { coreBudgetEnv, CoreBudgetVariable, projectCeilings, type CoreBudget } from './core-budget';
import { DOCKER_COMMAND_ENV, dockerAccess, dockerEnvNames } from './docker-access';
import { createDirectoryListings } from './directory-listings';
import { deniedEnvNames } from './env-allowlist';
import { createLaneEnvFile, removeLaneEnvFile } from './env-file';
import { ownedStacks, type ComposeStack } from './compose-stacks';
import {
  socketGateEngine,
  stopGateContainerWork,
  writeMarkingShims,
  type GateContainerEngine,
  type GateContainerWork,
} from './gate-container-work';
import { endSessionContainers, socketEngine, type EngineContainer } from './lane-containers';
import {
  claudeProtectedPaths,
  closedNotesPaths,
  SYSTEM_DOC_ROOTS,
  type FileAccessContext,
} from './file-access';
import {
  sandboxMcpServers,
  type McpSandboxes,
  type McpSandboxFailure,
  type SandboxedMcpServer,
  type StdioMcpServer,
} from './mcp-sandbox';
import { openReadsFor, OpenReadsScope, withGrantedSecrets, type OpenReads } from './open-reads';
import {
  buildLaneProfile,
  readListOverSandboxRoots,
  SandboxProfileError,
  SYSTEM_READS,
  type LaneProfileInput,
  type LaneSandboxSettings,
} from './profile';
import {
  laneRootsOf,
  projectAccess,
  type ProjectAccess,
  type ProjectAccessDeps,
} from './project-access';
import {
  createLaneProcessWatch,
  createLedgerSweep,
  createProcessLedger,
  LaneProcessFailure,
  removeProcessLedger,
  type LaneProcessWatch,
  type LaneProcessSetup,
  type LedgerSweep,
  type ProcessMember,
} from './lane-processes';
import { cachedProcessTable, systemOpenPaths, systemProcessTable } from './process-table';
import { isEqualOrUnder } from './protected-reads';
import { createSecretReadsDir, removeSecretReadsDir } from './secret-reads';
import {
  createSetupDir,
  EMPTY_SETUP,
  keepSetup,
  type SessionSetup,
  type SetupJudge,
} from './setup-dir';
import type { SetupInput } from './setup-input';
import { closableLaneGround, holdsSessionGround, setupReadRefusal } from './setup-reads';
import { allowlisted, type SandboxRuntime } from './srt-launch';
import {
  createLaneTempDir,
  laneTempRoot,
  MAX_SANDBOX_TMP_BYTES,
  removeAllAsync,
  removeLaneTempDirAsync,
  SYSTEM_TEMP_ROOTS,
} from './temp-dir';
import { laneWritableRoots } from './lane-writable';
import {
  launchYourMcpServers,
  type UnsandboxedStdioServer,
  type YourMcpServer,
} from './your-mcp-launch';

/** `env` with `PORT` and the app address set for a pass's app port, left as it is for any other session. */
function withAppPort(
  env: Readonly<Record<string, string>>,
  port: number | null,
): Record<string, string> {
  return port === null ? { ...env } : withAppEnv(env, { port });
}

/**
 * Tools a lane never needs: 10db makes its worktrees, and nothing a lane starts may outlive it. The
 * PreToolUse hook asks about them too, in case a later Claude Code names a new one.
 */
export const LANE_DISALLOWED_TOOLS: readonly string[] = [
  'EnterWorktree',
  'ExitWorktree',
  'CronCreate',
  'CronDelete',
  'CronList',
  'ScheduleWakeup',
  'RemoteTrigger',
  'PushNotification',
];

/** A folder the builder's editor reads its config from, which runs outside the sandbox. */
const isEditorConfig = (path: string): boolean => {
  const name = basename(path);
  return name === '.vscode' || name === '.idea';
};

/** What a sandboxed session hands Claude Code on top of its ordinary options. */

export interface LaneSandboxSpec {
  readonly settings: LaneSandboxSettings;
  /** The checkout's real path, which the profile builds on and does not list as writable. */
  readonly checkout: string;
  /** Merged over the session's env. */
  readonly env: Readonly<Record<string, string>>;
  /**
   * A command's whole environment, for an agent that starts commands from nothing: the allowlisted
   * names of the session env, the temp dir and every variable the sandbox sets. `LaneSession.commandEnv`
   * alone holds no `PATH`, `HOME` or `TMPDIR`, because a Claude Code lane inherits those.
   */
  readonly shellEnv: Readonly<Record<string, string>>;
  readonly disallowedTools: readonly string[];
  /**
   * The toolchain's secret patterns (`ToolchainAccess.secretPatterns`), for a runtime that opens by
   * path, such as Codex's. A closed profile keeps them out of `settings`: srt's `denyRead` takes no glob,
   * and the kernel already keeps what they name closed, since no read pattern matches it. An open base
   * (`openReads`) has no `/` deny to do that, so its `settings` carry them as the globs proven on the
   * pinned binary.
   */
  readonly secretPatterns: readonly string[];
  /** The read set an attended chat's `settings` opens; null for every other session. */
  readonly openReads: OpenReads | null;
  /**
   * Today's closed profile for the same session, which the start check falls back to when Claude Code
   * doesn't report the open one in force; null without `openReads`.
   */
  readonly closedSettings: LaneSandboxSettings | null;
  /** Permission rules that make Claude Code ask before the call, whatever the allow rules say. */
  readonly askRules: readonly string[];
}

/** One session's sandbox: its profile, its file-tool context and its temp dir. */
export interface LaneSession {
  readonly spec: LaneSandboxSpec;
  /** A live view: `providerSessionId` follows `setProviderSession`. */
  readonly fileAccess: FileAccessContext;
  /** The read set the session's commands open, or null: a closed profile. */
  readonly openReads: OpenReads | null;
  /** Why an attended chat got the closed profile (a folder that can't be listed, a link), for its note. */
  readonly openReadsClosed?: string;
  readonly tmpDir: string;
  /** Every variable the sandboxed shell has: the session env's, and those it leaves out. */
  readonly commandEnv: Readonly<Record<string, string>>;
  /** The core budget the session's commands were given; absent with none. */
  readonly coreBudget?: number;
  /** The repo's approved stdio servers, each launched under srt in a sandbox of its own. */
  readonly mcpServers: Readonly<Record<string, SandboxedMcpServer>>;
  /** Approved stdio servers left out because their sandbox couldn't be built. */
  readonly mcpFailures: readonly McpSandboxFailure[];
  /**
   * The builder's own stdio servers, each launched from the home with a sealed env. Optional only so a
   * session double built before them still types; `forSession` always sets it.
   */
  readonly yourMcpServers?: Readonly<Record<string, YourMcpServer>>;
  /** The builder's servers refused for what a lane can write, and the login variables dropped. */
  readonly yourMcpLeftOut?: readonly { readonly what: string; readonly why: string }[];
  /** What the session's setup brought along, as the sandbox kept it; empty without a setup. */
  readonly setup: SessionSetup;
  /**
   * Where a Read of the checkout's secret the builder allowed is served from, as a copy: a folder of
   * its own in the files root, which the kernel and the file-access judge close and no deny rule of
   * Claude Code's names. Null where no person is in the session to allow one.
   */
  readonly secretReadsDir: string | null;
  setProviderSession(id: string): void;
  /**
   * Starts watching the processes under the session's own process, the lane's commands among them.
   * With no start time (`ps` could not read it) the watch reads the process itself, on each sample
   * until it does. Resolves true once it knows the session's process, false while it does not.
   * Never rejects: a machine whose processes can't be read is told of in `endProcesses`.
   */
  trackProcesses(root: {
    readonly pid: number;
    readonly startedAt: string | null;
  }): Promise<boolean>;
  /**
   * Stops every process the session's commands started that still runs, however the session ended.
   * Run it once the lane process is gone and before `dispose`. Rejects when it could not read the
   * machine's processes.
   */
  endProcesses(): Promise<void>;
  /** What the session's process watch remembers now (`LaneProcessWatch.members`). */
  processMembers(): readonly ProcessMember[];
  /** Marks what the session runs now, so `endJobs` leaves it be; run it at its first command. */
  markOwn(): void;
  /** Stops the jobs its commands started since the mark and leaves the session running. */
  endJobs(): Promise<void>;
  /**
   * Removes the temp dirs and files, the servers' too. Run it once the lane process is gone. A second
   * call waits for the first.
   */
  dispose(): Promise<void>;
}

export interface LaneSessionInput {
  /** A project that leaves `sandboxDocker` out gets no Docker, as one with it off does. */
  readonly project: Pick<ProjectDto, 'id' | 'repoPath' | 'sandboxLoopback' | 'gateCommand'> &
    Partial<Pick<ProjectDto, 'sandboxDocker'>>;
  /** The session's launch env, before the sandbox's own is merged over it. */
  readonly env: Readonly<Record<string, string>>;
  /** The project's and the workstream's stored permission rules. */
  readonly rules: readonly Pick<PermissionRuleDto, 'toolName' | 'pattern'>[];
  readonly resumeProviderSessionId: string | null;
  /** The config dir of the account the session runs on, where Claude Code saves its tool results. */
  readonly configDir: string;
  /**
   * Every project's checkout. A lane can write its own, so a PATH entry inside any of them is dropped
   * before the toolchain is read: no lane can change another's profile or refuse its session.
   */
  readonly checkouts: readonly string[];
  /** The repo's approved stdio MCP servers, expanded: each runs under srt, never as written. */
  readonly mcpServers: Readonly<Record<string, StdioMcpServer>>;
  /**
   * The builder's own approved stdio servers, expanded: each runs outside the sandbox from the home, unless
   * it would run what a lane can write. None by default.
   */
  readonly yourMcpServers?: Readonly<Record<string, UnsandboxedStdioServer>>;
  /** The root this session's temp dir is made in; the temp root by default. */
  readonly tempRoot?: string;
  /**
   * The agent the session runs. Only a Codex session's temp dir may be longer than
   * `MAX_SANDBOX_TMP_BYTES`: no Claude Code or srt runs in it.
   */
  readonly provider: Provider;
  /**
   * A session that changes nothing in the checkout, a Plan conversation's: its commands write only
   * its own temp dir, the checkout as a whole being denied over the write Claude Code opens itself.
   * It never gets the Docker socket, whatever the project's switch says.
   */
  readonly readOnly?: boolean;
  /**
   * The project's folder is one of 10db's own, not a repository (a second opinion's context folder): no git
   * dirs are read for it. Only a read-only session may ask for it, so nothing in it is written.
   */
  readonly repository?: false;
  /** A chat's session may run a command outside its sandbox when the hook and the builder allow it. */
  readonly allowUnsandboxedCommands?: boolean;
  /**
   * An attended chat's commands read the Mac but secrets (`machine`), or the registered projects (`projects`).
   * `projects` are the registered projects' checkouts, never worktrees. Absent: the closed base.
   */
  readonly openReads?: {
    readonly scope: OpenReadsScope;
    readonly projects: readonly string[];
  };
  /**
   * A person is in the session (a pass): a Read of one of the checkout's `.env*` files asks the
   * builder on a card instead of being refused, as in Claude Code. The kernel still denies them to
   * commands, and every other file tool and search is refused as in a lane.
   */
  readonly attended?: boolean;
  /**
   * Told, at the end of a turn or of the session, of the compose projects the session started that
   * its own checks tied to it (`ownedStacks`), so they can be removed once its task is over. Never
   * called with none. A throw is logged and ignored.
   */
  readonly onComposeStacks?: (stacks: readonly ComposeStack[]) => void;
  /** The copy the session's batch runs in (`copyIdForBatch`); absent or null for any other session. */
  readonly copyId?: CopyId | null;
  /** The port 10db picked for the pass's copy app, set as `PORT` and the app address for a pass's QA step that starts it. */
  readonly appPort?: number | null;
  /**
   * The pictures pasted into the lane's task's thread, which its file tools may read though the data
   * directory holds them (Workbench spec §13). Its commands read none. Plan has no task, so none.
   */
  readonly taskFiles?: string;
  /**
   * The plan's folder, for a session whose chat has a plan: open to the file tools and a read-only kernel
   * grant of exactly it, never a write and never its parent, so a Codex session reads its files too. Opened
   * only when it exists, so the caller makes it before the session starts.
   */
  readonly planFiles?: string;
  /**
   * The folder the project names for its notes, as a real path `checkNotesFolder` passed: its commands read and
   * write it, a read-only session's too, but never what git, an agent or an editor would run from its top outside
   * the sandbox (`closedNotesPaths`). Only a chat's session gets one.
   */
  readonly notes?: string;
  /**
   * The builder's skills and plugins and the project's cleaned definitions to bring along. Each real
   * path is judged before it opens read-only to the session; none is given to the gate or a repo server.
   */
  readonly setup?: SetupInput;
}

/** What a session's setup would load and leave out, judged as a session judges it; nothing is written. */
export interface SetupJudgement {
  readonly loaded: SessionSetup['loaded'];
  readonly leftOut: SessionSetup['leftOut'];
}

/** What the builder's terminal takes along from a chat's session: its setup and servers, made in a folder of its own. */
export interface TakeoverSandboxInput {
  readonly project: LaneSessionInput['project'];
  /** The session's launch env, which the project's servers are allowlisted from. */
  readonly env: Readonly<Record<string, string>>;
  /** The config dir of the account the chat runs on. */
  readonly configDir: string;
  readonly checkouts: readonly string[];
  readonly setup: SetupInput;
  /** The copy the chat's batch runs in; absent or null for a chat with none. */
  readonly copyId?: CopyId | null;
  readonly yourMcpServers: Readonly<Record<string, UnsandboxedStdioServer>>;
  /** The project's approved stdio servers, each launched under srt. */
  readonly projectStdio: Readonly<Record<string, StdioMcpServer>>;
  /** The takeover folder: the setup dir and each server's sealed files are made in it. */
  readonly filesRoot: string;
}

export interface TakeoverSandbox {
  readonly setup: SessionSetup;
  readonly yourMcpServers: Readonly<Record<string, YourMcpServer>>;
  readonly projectMcpServers: Readonly<Record<string, SandboxedMcpServer>>;
  /** The project servers' temp dirs, which the startup sweep leaves alone while the takeover lives. */
  readonly tempDirs: readonly string[];
  /** What the setup, the builder's servers and the project's servers left out, and why. */
  readonly leftOut: readonly { readonly what: string; readonly why: string }[];
  /** Removes the setup dir, the servers' sealed files and temp dirs. */
  remove(): Promise<void>;
}

export interface LaneSandbox {
  forSession(input: LaneSessionInput): Promise<LaneSession>;
  /**
   * The setup and servers of a chat's session, for its terminal: judged as the session's are, with no profile
   * of its own and no lane process to watch.
   */
  forTakeover(input: TakeoverSandboxInput): Promise<TakeoverSandbox>;
  /** The Settings preview of a project's setup: `keepSetup` against the project's access. */
  judgeSetup(
    project: LaneSessionInput['project'],
    input: SetupInput,
    checkouts?: readonly string[],
  ): Promise<SetupJudgement>;
}

/** The daemon's logger, as far as the sandbox tells it what it could not do. */
export interface SandboxLog {
  warn(fields: object, message: string): void;
  /**
   * Names each container and process a session's end stopped, and times a chat's secret walks; left out,
   * only the failures are told.
   */
  info?(fields: object, message: string): void;
}

export interface LaneSandboxDeps extends Omit<ProjectAccessDeps, 'tmpRoot'> {
  /** Where temp dirs are made, `laneTempRoot()` by default; tests pass a short temp root. */
  readonly tmpRoot?: string;
  /** srt, which runs the repo's stdio MCP servers. */
  readonly runtime: SandboxRuntime;
  /** How a session's processes are read and stopped; tests pass fakes. The system's by default. */
  readonly processes?: LaneProcessSetup;
  /**
   * Sweeps again what an ended session's ledger still names when its end could not stop it. The
   * daemon passes the one its start uses for what a dead daemon left; one of its own by default.
   */
  readonly ledgers?: LedgerSweep;
  /** Told, once per kind and session, what the watch of a session's processes could not do. */
  readonly log?: SandboxLog;
  /** Paces the reading of each repo MCP server's log of refused hosts; the system's by default. */
  readonly clock?: Clock;
  /**
   * A starting session's share of the cores, which its commands' test and build runs keep to
   * (`coreBudgetEnv`); with none, no budget is set.
   */
  readonly coreBudget?: () => CoreBudget;
  /** The readable name of a session's copy, set beside its id; none by default. */
  readonly copyName?: CopyNameOf;
  /**
   * Where the daemon makes lane copies. The file tools refuse (no card) a path under it that is not
   * in the session's own copy.
   */
  readonly worktreeRoot: string;
  /**
   * Every folder a project names for its notes, read as each session starts: a chat's session writes them, so
   * none of the builder's servers runs from one. None by default.
   */
  readonly notesFolders?: () => readonly string[];
  /**
   * The engine behind a session's Docker sockets as the end of its marked `docker compose exec` and
   * `run` commands reaches it (`stopGateContainerWork`); the engine's own sockets by default. Tests
   * pass a fake.
   */
  readonly containerWork?: (sockets: readonly string[]) => GateContainerEngine;
}

/** The file the marking `docker` creates in a session's temp dir when it marks a command. */
const CONTAINER_WORK_MARKER = 'container-work';

/** How the log names a container: its first name, or its id, and its image. */
const containerLabel = (container: EngineContainer): string =>
  `${container.names[0] ?? container.id} (${container.image})`;

/** Says in the log what the end of a session stopped in the project's containers, and what it could not. */
function logContainerWork(
  log: SandboxLog | undefined,
  projectId: string,
  work: GateContainerWork,
): void {
  for (const container of work.stoppedContainers)
    log?.info?.({ projectId, container }, 'stopped a container a lane session ran');
  for (const p of work.signalled)
    log?.info?.(
      { projectId, container: p.container, pid: p.pid, command: p.command, signal: p.signal },
      'stopped a process a lane session started in a container',
    );
  for (const failure of work.failures)
    log?.warn(
      {
        projectId,
        what: failure.what,
        err: failure.error instanceof Error ? failure.error.message : String(failure.error),
      },
      'could not stop what a lane session started in a container',
    );
}

/** What the log is told when a session's process watch fails, by what it could not do. */
const WATCH_FAILURES: Readonly<Record<LaneProcessFailure, string>> = {
  [LaneProcessFailure.Ledger]:
    'a lane session’s process ledger could not be written, so a daemon that dies now leaves running what the ledger lacks',
  [LaneProcessFailure.Table]:
    'the process table could not be read for a lane session, so what its commands start is not seen until a reading succeeds',
  [LaneProcessFailure.OpenPaths]:
    'the open files of launchd’s children could not be read for a lane session, so a job its command handed off at once may not be found',
};

/** Where one session's files go: its temp dir's root, and the root of its env file and ledger. */
interface SessionRoots {
  readonly temp: string;
  readonly files: string;
}

/**
 * Removes a session's env file and temp dir; see `removeAllAsync`. The lane fills its temp dir with
 * what it likes (a package store, a clone), so the event loop never waits on its removal.
 */
function removeLaneFiles(
  envFile: string | null,
  tmpDir: string,
  roots: SessionRoots,
): Promise<void> {
  return removeAllAsync([
    ...(envFile === null
      ? []
      : [
          () => {
            removeLaneEnvFile(envFile, roots.files);
          },
        ]),
    () => removeLaneTempDirAsync(tmpDir, roots.temp),
  ]);
}

/** `path` with its links resolved, as `lsof` reports a working directory; `path` when it can't be. */
function realPathOr(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/** The longest a session's temp dir path may be, by the agent that runs in it. */
function tempDirLimit(provider: Provider): number | null {
  switch (provider) {
    case Provider.Claude:
      return MAX_SANDBOX_TMP_BYTES;
    case Provider.Codex:
      return null;
  }
}

/** Claude Code's spelling of an absolute path in a permission rule: `//` stands for the root. */
const ruleScope = (path: string): string => `/${path}`;

/** The file tools' rules that keep a secret closed: a file by its path, a folder with its tree. */
function secretReadRules(path: string): string[] {
  let folder = false;
  try {
    folder = statSync(path).isDirectory();
  } catch {
    // Gone or unreadable now: its own path is still denied.
  }
  const rule = `Read(${ruleScope(path)})`;
  return folder ? [rule, `Read(${ruleScope(path)}/**)`] : [rule];
}

/**
 * How a session's setup is judged, from the project's access. `moreNeeds` are paths the session reads
 * beyond its checkout, worktree root, git common dir, stored Reads and toolchain: a lane-writable folder
 * in a skill root that is, holds or lies in one is never denied whole. `notesFolders` are lane-writable
 * ground: a chat's session writes them, so no setup opens from one.
 */
function setupJudge(
  home: string,
  access: ProjectAccess,
  { worktreeRoot, notesFolders }: Pick<LaneSandboxDeps, 'worktreeRoot' | 'notesFolders'>,
  moreNeeds: readonly string[] = [],
): SetupJudge {
  const notes = notesFolders?.() ?? [];
  const ctx = {
    home: realPathOr(home),
    protectedReads: access.protectedReads,
    secretFiles: [...access.checkoutSecrets, ...access.toolchain.secretFiles],
    sandboxRoots: access.sandboxRoots,
    laneWritable: [
      ...access.writableRoots,
      ...[worktreeRoot, ...notes].flatMap((path) => [path, realPathOr(path)]),
    ],
  };
  const needs = [
    access.checkout,
    worktreeRoot,
    ...access.gitReads,
    ...access.readList,
    ...access.toolchain.reads,
    ...moreNeeds,
  ].map(realPathOr);
  const secrets = access.checkoutSecrets.map(foldPathCase);
  return {
    refuse: (real) => setupReadRefusal(real, ctx),
    holdsSessionGround: (real) => holdsSessionGround(real, ctx),
    closableGround: (real) => closableLaneGround(real, ctx, needs),
    // A copy is read before the sandbox lists the checkout's secrets: a `.env` link may lead to one.
    isCheckoutSecret: (source) => {
      const path = foldPathCase(join(access.checkout, source));
      return secrets.some((secret) => isEqualOrUnder(path, secret));
    },
  };
}

/** Builds each lane session's sandbox: one profile, one temp dir and one file-tool context. */
export function createLaneSandbox(given: LaneSandboxDeps): LaneSandbox {
  // One for every session, so each start lists again only the folders that changed since the last.
  const deps = { ...given, listDirectory: given.listDirectory ?? createDirectoryListings() };
  const tmpRoot = deps.tmpRoot ?? laneTempRoot();
  const { filesRoot } = deps;
  // Every session samples together: one `ps` serves them all.
  const processDeps: LaneProcessSetup = deps.processes ?? {
    table: systemProcessTable,
    sampleTable: cachedProcessTable(systemProcessTable, 500),
    openPaths: systemOpenPaths,
  };
  const ledgers = deps.ledgers ?? createLedgerSweep(filesRoot, processDeps);
  return {
    async forSession(input) {
      // Its git state goes unread, so nothing may write the folder.
      if (input.repository === false && input.readOnly !== true)
        throw new SandboxProfileError(
          'checkout',
          `a folder that is not a repository is opened only to a read-only session: ${input.project.repoPath}`,
        );
      const now = (): number => deps.clock?.now().getTime() ?? Date.now();
      // A container that last started before this is never the session's.
      const sessionStart = now();
      const roots: SessionRoots = { temp: input.tempRoot ?? tmpRoot, files: filesRoot };
      // The session's own root is one lanes write, whether or not the daemon listed it.
      const laneRoots = [...new Set([...laneRootsOf({ ...deps, tmpRoot }), roots.temp])];
      const accessStarted = performance.now();
      const access = await projectAccess(
        { ...deps, tmpRoot, laneWritableRoots: laneRoots },
        {
          project: input.project,
          env: input.env,
          rules: input.rules,
          configDirs: [input.configDir],
          checkouts: input.checkouts,
          ...(input.repository === false ? { repository: false } : {}),
        },
      );
      const accessMs = Math.round(performance.now() - accessStarted);
      const { checkout, toolchain, readList } = access;
      const protectedList = access.protectedReads;
      const secretFiles = [...access.checkoutSecrets, ...toolchain.secretFiles];
      const secretsOnCard = input.attended === true ? [...access.checkoutSecrets] : [];
      const tmpDir = createLaneTempDir(roots.temp, tempDirLimit(input.provider));
      // The session's own temp dir root is closed to every other sandbox too.
      const sandboxRoots = [...new Set([...access.sandboxRoots, roots.temp])];
      // Once per session, though the lane's profile and each repo server's leave each one out.
      for (const entry of readListOverSandboxRoots(readList, sandboxRoots))
        deps.log?.warn(
          { projectId: input.project.id, entry },
          "a read list entry holds a root where 10db keeps sandboxes' files, so the lane's profile leaves it out and the lane can't read it",
        );
      let envFile: string | null = null;
      let ledger: string | null = null;
      let mcp: McpSandboxes | null = null;
      let yours: ReturnType<typeof launchYourMcpServers> | null = null;
      let setupDir: ReturnType<typeof createSetupDir> | null = null;
      let readsDir: string | null = null;
      try {
        // Lane-writable ground, a protected read, a secret or a sandbox root never opens. An open-read
        // chat reads every checkout, so none of them may be denied whole.
        if (input.setup !== undefined)
          setupDir = createSetupDir(
            filesRoot,
            input.setup,
            setupJudge(deps.home, { ...access, sandboxRoots }, deps, [
              ...(input.openReads === undefined
                ? []
                : [...input.checkouts, input.project.repoPath]),
              ...(input.planFiles === undefined ? [] : [input.planFiles]),
              ...(input.notes === undefined ? [] : [input.notes]),
              ...(input.taskFiles === undefined ? [] : [input.taskFiles]),
            ]),
            deps.home,
          );
        const setup = setupDir?.setup ?? EMPTY_SETUP;
        const setupSecrets = setup.secretFiles;
        // What the profile opens of the setup: never a read that is, or lies in, a secret file.
        const setupReads = setup.reads.filter(
          (read) => !setupSecrets.some((secret) => isEqualOrUnder(read, secret)),
        );
        const ownSetupDir = setup.reads[0];
        // The plan's folder is read-only here and only when it exists, so a file dropped into the folder
        // later lands inside what the warm session already has.
        const planReads =
          input.planFiles !== undefined && existsSync(input.planFiles) ? [input.planFiles] : [];
        const notes = input.notes === undefined ? [] : [input.notes];
        // Outside every lane-writable dir: it names the processes to stop after a daemon restart.
        // Named for this daemon, so a later one leaves it alone while this one runs, and held, so
        // this one's sweep does too until the session is gone.
        ledger = createProcessLedger(filesRoot, processDeps.ownPid ?? process.pid);
        ledgers.hold(ledger);
        if (input.attended === true) readsDir = createSecretReadsDir(filesRoot);
        const told = new Set<LaneProcessFailure>();
        // With the project's Docker switch on, the lane's commands may reach the engine (Claude's
        // sandbox and Codex's both read the profile's sockets); off, they get no socket. A read-only
        // session never does: a container could write the checkout or mount any host folder.
        const docker =
          input.project.sandboxDocker && input.readOnly !== true
            ? dockerAccess(deps.home, input.env)
            : null;
        const dockerNames: ReadonlySet<string> | undefined =
          docker === null ? undefined : new Set(dockerEnvNames(input.env));
        const engineEnv = docker === null ? {} : DOCKER_COMMAND_ENV;
        // Fixed for the session: its commands read it from the env file and env made here.
        const cores = deps.coreBudget?.();
        const budget =
          cores === undefined
            ? {}
            : coreBudgetEnv(
                cores.share,
                input.env,
                projectCeilings(
                  checkout,
                  input.project.gateCommand === null ? [] : [input.project.gateCommand],
                  cores.readCheckoutFile,
                ),
              );
        const commandEnv = withAppPort(
          withCopyId(
            { ...prepareCommandEnv(tmpDir, deps.home, input.env), ...budget, ...engineEnv },
            input.copyId ?? null,
            deps.copyName ?? noCopyName,
          ),
          input.appPort ?? null,
        );
        // A `docker compose exec` the shell starts is run by the engine, outside every process
        // tree: stopping its client leaves the command running in the container, writing through the
        // bind mount. So the shell's PATH leads with a `docker` that marks each command it starts in
        // a container with this session's run id, and the session's end stops what carries the mark
        // (`endContainerWork`). The env file and Codex's shell env carry the PATH; the session env
        // never does, since Claude Code runs outside the sandbox and must not run what a lane can write.
        // A session whose env has no PATH has none to put the shims before, so it is left unmarked.
        const containerRun = randomUUID();
        const containerMarker = join(tmpDir, CONTAINER_WORK_MARKER);
        let shimmedPath: { PATH: string } | null = null;
        const searchPath = input.env['PATH'];
        if (docker !== null && searchPath !== undefined) {
          const binDir = join(tmpDir, 'bin');
          mkdirSync(binDir, { mode: 0o700 });
          writeMarkingShims(binDir, { runId: containerRun, marker: containerMarker, searchPath });
          shimmedPath = { PATH: [binDir, searchPath].join(':') };
        }
        // Claude Code strips some of these from a sandboxed command's env; the shell sets every one
        // of them again from this file before each command, and holds the file open from then on.
        envFile = createLaneEnvFile({ ...commandEnv, ...shimmedPath }, filesRoot);
        // A job a command hands to launchd at once is named by a path it holds in the lane's own
        // temp dir (its working dir, or the output file Claude Code gives each command there), or by
        // the env file its shell opened and the job inherited, which only this session can open,
        // even when it was started with `nohup` or `setsid` and writes into the checkout. Never by
        // working in the checkout: other lanes and the builder run their jobs there too.
        const ownEnvFile = envFile;
        const watch: LaneProcessWatch = createLaneProcessWatch({
          ...processDeps,
          ledger,
          places: [...new Set([tmpDir, realPathOr(tmpDir), ownEnvFile, realPathOr(ownEnvFile)])],
          // Each kind once per session: the watch samples every second.
          onError: (failure, error) => {
            if (told.has(failure)) return;
            told.add(failure);
            deps.log?.warn(
              {
                projectId: input.project.id,
                tmpDir,
                failure,
                err: error instanceof Error ? error.message : String(error),
              },
              WATCH_FAILURES[failure],
            );
          },
        });
        // A container the session's commands started runs in the engine, outside every process
        // tree. One tied to the temp dir, or bind-mounting the checkout when that is the session's own
        // copy, is stopped (never removed). One tied only to a folder others share is named in the
        // log, since the builder runs their own containers there; so is a compose stack in the
        // checkout, which the task's later steps reuse and a read-only step could not start again.
        const engine = docker === null ? null : socketEngine(docker.sockets);
        const ownCopy =
          input.copyId != null ||
          isEqualOrUnder(checkout, deps.worktreeRoot) ||
          isEqualOrUnder(realPathOr(checkout), realPathOr(deps.worktreeRoot));
        let engineTold = false;
        const endContainers = async (since: number): Promise<void> => {
          if (engine === null) return;
          const scope = {
            since,
            checkout: [...new Set([checkout, realPathOr(checkout)])],
            tempDirs: [...new Set([tmpDir, realPathOr(tmpDir)])],
            ownCopy,
          };
          const ending = await endSessionContainers(engine, scope);
          const stacks = ownedStacks([...ending.stopped, ...ending.named], scope);
          if (stacks.length > 0 && input.onComposeStacks !== undefined) {
            try {
              input.onComposeStacks(stacks);
            } catch (error) {
              deps.log?.warn(
                {
                  projectId: input.project.id,
                  err: error instanceof Error ? error.message : String(error),
                },
                'the compose projects a lane session started could not be recorded, so they are not removed when its task ends',
              );
            }
          }
          if (ending.named.length > 0)
            deps.log?.warn(
              { projectId: input.project.id, containers: ending.named.map(containerLabel) },
              'a lane session started containers that were left running: a compose stack in its checkout, which later steps reuse, or containers in a folder others share',
            );
          if (ending.failures.length > 0 && !engineTold) {
            engineTold = true;
            deps.log?.warn(
              {
                projectId: input.project.id,
                failures: ending.failures.map(({ what, error }) => ({
                  what,
                  err: error instanceof Error ? error.message : String(error),
                })),
              },
              'the container engine could not list, inspect or stop what a lane session started, so those containers may still run',
            );
          }
        };
        // Stops what the session's marked `docker` started in the engine's containers: a container it
        // ran, and the processes of its `exec`s. A session that marked nothing costs no engine call.
        const containerWorkEngine =
          docker === null ? null : (deps.containerWork ?? socketGateEngine);
        const endContainerWork = async (): Promise<void> => {
          if (docker === null || containerWorkEngine === null) return;
          try {
            // The lane can write its temp dir, so the marker is only looked at, never followed.
            if (!lstatSync(containerMarker).isFile()) return;
          } catch {
            return;
          }
          logContainerWork(
            deps.log,
            input.project.id,
            await stopGateContainerWork(containerWorkEngine(docker.sockets), containerRun),
          );
        };
        let markedAt: number | null = null;
        // The file carries every variable; the session env, which Claude Code and its own git run
        // with outside the sandbox, leaves out those that name a path the lane can write.
        const env: Record<string, string> = {
          ...withoutTempDirPaths(commandEnv, tmpDir),
          CLAUDE_CODE_TMPDIR: tmpDir,
          CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: '1',
          CLAUDE_ENV_FILE: envFile,
        };
        const profile: LaneProfileInput = {
          ...(input.allowUnsandboxedCommands === true ? { allowUnsandboxedCommands: true } : {}),
          checkout,
          tmpDir,
          protectedReads: protectedList,
          secretFiles: access.checkoutSecrets,
          setupSecrets,
          toolchainSecrets: toolchain.secretFiles,
          toolchainReads: toolchain.reads,
          toolchainPatterns: toolchain.patterns,
          allowedDomains: access.hosts,
          readList,
          // A linked worktree's common dir is read for the git a lane runs, never written.
          // The env file is read to set up each command's shell, in case that happens in the sandbox;
          // the files root lies in no protected read, so the grant stays.
          extraReads: [envFile, ...access.gitReads, ...(docker?.reads ?? []), ...notes],
          // Claude Code opens the checkout for writing itself; Docker's builder state and the project's
          // notes folder are the only other writes.
          extraWrites: [...(docker?.writes ?? []), ...notes],
          // Claude Code would otherwise open the checkout's git state with the checkout, and a
          // project nested in it.
          denyWrites: [
            ...(input.readOnly === true ? [checkout] : []),
            ...access.gitState,
            ...access.otherCheckouts,
            ...access.pinnedTools,
            ...notes.flatMap((folder) => closedNotesPaths(folder)),
          ],
          sandboxRoots,
          ownFiles: [envFile, ...(ownSetupDir === undefined ? [] : [ownSetupDir])],
          setupReads: [...setupReads, ...planReads],
          loopback: input.project.sandboxLoopback,
          dockerSockets: docker?.sockets ?? [],
          // The sandbox set the budget's and the engine's variables itself, off the allowlist. The engine's is
          // filtered out after, since its name reads like a secret's, which `deniedEnvNames` always denies.
          deniedEnvNames: deniedEnvNames(
            { ...input.env, ...env },
            new Set([...(dockerNames ?? []), ...Object.keys(budget)]),
          ).filter((name) => !Object.hasOwn(engineEnv, name)),
        };
        const closedSettings = buildLaneProfile(profile);
        let openReads: OpenReads | null = null;
        let openReadsClosed: string | undefined;
        let settings = closedSettings;
        if (input.openReads !== undefined) {
          // A link target may hold none of what a session reads.
          const needed = [
            deps.home,
            ...input.checkouts,
            tmpDir,
            ...SYSTEM_READS,
            ...profile.extraReads,
            ...toolchain.reads,
            ...readList,
          ];
          const walksStarted = performance.now();
          const found = await openReadsFor({
            checkout,
            projects: input.openReads.projects,
            home: deps.home,
            scope: input.openReads.scope,
            needed,
            list: deps.listDirectory,
          });
          if (found.kind === 'closed') openReadsClosed = found.why;
          else {
            try {
              const reads = await withGrantedSecrets(found.reads, {
                grants: [
                  ...readList,
                  ...planReads,
                  ...notes,
                  ...(found.reads.scope === OpenReadsScope.Machine ? toolchain.reads : []),
                ],
                regions: [...protectedList, ...sandboxRoots, ...found.reads.closedRegions],
                // A store the session's own reads name stays open: Docker's client reads its config.
                reads: docker?.reads ?? [],
                list: deps.listDirectory,
              });
              settings = buildLaneProfile({
                ...profile,
                openReads: reads,
                secretPatterns: toolchain.secretPatterns,
              });
              openReads = reads;
            } catch (error) {
              if (!(error instanceof SandboxProfileError)) throw error;
              openReadsClosed = error.message;
            }
          }
          deps.log?.info?.(
            {
              projectId: input.project.id,
              projects: input.openReads.projects.length,
              // The checkout's own secret walk, with the git dirs and the toolchain read beside it.
              accessMs,
              openReadsMs: Math.round(performance.now() - walksStarted),
            },
            "looked for secret files before an attended chat's start",
          );
          if (openReads === null)
            deps.log?.warn(
              { projectId: input.project.id, why: openReadsClosed },
              "an attended chat's open read profile could not be built, so it runs on the closed profile",
            );
        }
        // The config dir and its ancestors stay readable to the file tools, which open the
        // session's own saved tool results there; the guard, the broker and the kernel hold them.
        // A task with pictures, and the setup's reads, keep the way down to them open, and Claude
        // Code denies everything beside it that is there now; what is made later, another task's
        // folder among it, is left to the guard and the file tools' judge, which refuse it.
        const pictures =
          input.taskFiles !== undefined && existsSync(input.taskFiles) ? input.taskFiles : null;
        const openInside = [
          ...(pictures === null ? [] : [pictures]),
          ...setupReads,
          ...planReads,
          ...notes,
        ];
        // An open chat's file tools keep its closed regions, credential stores and secret files closed
        // too, for the Grep inside a checkout; a stored Read rule's folder opens in a region as a setup read
        // does. No name glob rule is added: it would close `.env.example` to the Read tool.
        // A checkout under a closed region (an external disk, iCloud Drive) keeps the way down to it open.
        const reopened = [
          ...openInside,
          ...(openReads === null
            ? []
            : [...readList, checkout, input.project.repoPath, ...input.checkouts]),
        ];
        const deniedToFileTools = [
          ...protectedList,
          ...(openReads === null
            ? []
            : [...openReads.credentialStores, ...openReads.closedRegions]),
        ]
          .filter((path) => !isEqualOrUnder(input.configDir, path))
          .flatMap((path) => {
            const open = reopened.filter((target) => isEqualOrUnder(target, path));
            return open.length === 0 ? [path] : besideTheWays(path, open);
          });
        mcp = sandboxMcpServers({
          access,
          home: deps.home,
          tmpRoot,
          filesRoot,
          sandboxRoots,
          runtime: deps.runtime,
          env: input.env,
          copyId: input.copyId ?? null,
          copyName: deps.copyName ?? noCopyName,
          servers: input.mcpServers,
          ...(deps.log === undefined ? {} : { log: deps.log }),
          ...(deps.clock === undefined ? {} : { clock: deps.clock }),
        });
        yours = launchYourMcpServers({
          home: deps.home,
          filesRoot,
          laneWritable: laneWritableRoots({
            checkouts: [...input.checkouts, input.project.repoPath, checkout],
            worktreeBase: deps.worktreeRoot,
            notesFolders: deps.notesFolders?.() ?? [],
            sandboxTempRoots: laneRoots,
            systemTempRoots: SYSTEM_TEMP_ROOTS,
          }),
          servers: input.yourMcpServers ?? {},
        });
        const claudeProtected = claudeProtectedPaths(checkout);
        const spec: LaneSandboxSpec = {
          settings,
          checkout,
          env,
          shellEnv: withAppPort(
            withCopyId(
              {
                ...allowlisted(input.env, dockerNames),
                TMPDIR: tmpDir,
                ...commandEnv,
                ...shimmedPath,
              },
              input.copyId ?? null,
              deps.copyName ?? noCopyName,
            ),
            input.appPort ?? null,
          ),
          disallowedTools: [
            ...LANE_DISALLOWED_TOOLS,
            ...deniedToFileTools.flatMap((path) => [
              `Read(${ruleScope(path)})`,
              `Read(${ruleScope(path)}/**)`,
            ]),
            // Every secret stays denied to the file tools, Grep and Glob among them, even where a
            // person may allow a Read: that Read is served from a copy (`secretReadsDir`).
            ...[...secretFiles, ...setupSecrets, ...(openReads?.secretFiles ?? [])].flatMap(
              secretReadRules,
            ),
            // A toolchain version installed later keeps its `etc` and npmrcs closed too.
            ...toolchain.secretPatterns.flatMap((entry) => [
              `Read(${ruleScope(entry)})`,
              `Read(${ruleScope(entry)}/**)`,
            ]),
          ],
          secretPatterns: toolchain.secretPatterns,
          openReads,
          closedSettings: openReads === null ? null : closedSettings,
          // A lane nobody watches writes the checkout's agent config without a card:
          // none of it runs before the builder approves it. Editor config runs when the builder
          // opens the folder, so it still asks.
          askRules: [
            ...(input.attended === true ? claudeProtected.files : []).flatMap((path) => [
              `Edit(${ruleScope(path)})`,
              `Write(${ruleScope(path)})`,
            ]),
            ...claudeProtected.directories
              .filter((path) => input.attended === true || isEditorConfig(path))
              .flatMap((path) => [`Edit(${ruleScope(path)}/**)`, `Write(${ruleScope(path)}/**)`]),
          ],
        };
        let providerSessionId = input.resumeProviderSessionId;
        const fileAccess: FileAccessContext = {
          checkout: input.project.repoPath,
          home: deps.home,
          protectedReads: protectedList,
          secretFiles: [...secretFiles, ...setupSecrets],
          secretPatterns: toolchain.secretPatterns,
          ...(secretsOnCard.length === 0 ? {} : { secretsOnCard }),
          readList,
          ...(openReads === null ? {} : { openReads }),
          systemDocRoots: SYSTEM_DOC_ROOTS,
          ...(input.taskFiles === undefined ? {} : { filesDir: input.taskFiles }),
          configDir: input.configDir,
          // Every root lanes write and the files root: another lane's temp dir, in either lanes'
          // root, and a file that holds a sandbox are never a lane's to read or write.
          sandboxTemp: {
            roots: [...laneRoots, filesRoot],
            own: tmpDir,
          },
          worktreeRoot: deps.worktreeRoot,
          // The plan's and the notes folders are read as the setup's are: a command that reads one settles read-only.
          setupReads: [...setupReads, ...planReads, ...notes],
          get providerSessionId() {
            return providerSessionId;
          },
        };
        const ownLedger = ledger;
        const ownMcp = mcp;
        const ownYours = yours;
        const ownSetup = setupDir;
        const ownReads = readsDir;
        let disposed: Promise<void> | null = null;
        return {
          spec,
          fileAccess,
          openReads,
          ...(openReadsClosed === undefined ? {} : { openReadsClosed }),
          tmpDir,
          commandEnv,
          ...(deps.coreBudget === undefined
            ? {}
            : { coreBudget: Number(budget[CoreBudgetVariable.Budget]) }),
          mcpServers: ownMcp.servers,
          mcpFailures: ownMcp.failures,
          yourMcpServers: ownYours.servers,
          yourMcpLeftOut: ownYours.leftOut,
          setup,
          secretReadsDir: ownReads,
          setProviderSession(id) {
            providerSessionId = id;
          },
          trackProcesses: (root) => watch.track(root),
          // Containers are ended whatever the watch does, and never mask its rejection. What the
          // session's commands started in them goes first, so a process is told to stop before its
          // container is.
          async endProcesses() {
            try {
              await watch.end();
            } finally {
              try {
                await endContainerWork();
              } catch (error) {
                deps.log?.warn(
                  {
                    projectId: input.project.id,
                    err: error instanceof Error ? error.message : String(error),
                  },
                  'what a lane session started in the dev containers could not be stopped, so it may still run',
                );
              } finally {
                await endContainers(sessionStart);
              }
            }
          },
          processMembers: () => watch.members(),
          markOwn: () => {
            markedAt ??= now();
            watch.markOwn();
          },
          // A turn's containers are those started since the mark, so one the session's own start
          // brought up (a Docker-based MCP server) runs on until the session ends.
          async endJobs() {
            try {
              await watch.endJobs();
            } finally {
              if (markedAt !== null) await endContainers(markedAt);
            }
          },
          dispose() {
            disposed ??= removeAllAsync([
              () => ownMcp.dispose(),
              () => {
                ownYours.dispose();
              },
              () => removeLaneFiles(ownEnvFile, tmpDir, roots),
              () => {
                ownSetup?.remove();
              },
              () => {
                if (ownReads !== null) removeSecretReadsDir(ownReads);
              },
              () => {
                // Processes it could not stop stay named: the sweep tries them again while the
                // daemon runs, and the next start does if it never can.
                const kept = watch.pending();
                ledgers.release(ownLedger);
                if (kept) ledgers.later();
                else removeProcessLedger(ownLedger, filesRoot);
              },
            ]);
            return disposed;
          },
        };
      } catch (error) {
        try {
          const made = mcp;
          const launched = yours;
          await removeAllAsync([
            ...(made === null ? [] : [() => made.dispose()]),
            ...(launched === null
              ? []
              : [
                  () => {
                    launched.dispose();
                  },
                ]),
            () => removeLaneFiles(envFile, tmpDir, roots),
            () => {
              setupDir?.remove();
            },
            () => {
              if (readsDir !== null) removeSecretReadsDir(readsDir);
            },
            ...(ledger === null
              ? []
              : [
                  () => {
                    if (ledger === null) return;
                    ledgers.release(ledger);
                    removeProcessLedger(ledger, filesRoot);
                  },
                ]),
          ]);
        } catch {
          // The error that stopped the session is the one to report.
        }
        throw error;
      }
    },
    async forTakeover(input) {
      const laneRoots = laneRootsOf({ ...deps, tmpRoot });
      const access = await projectAccess(
        { ...deps, tmpRoot, laneWritableRoots: laneRoots },
        {
          project: input.project,
          env: input.env,
          rules: [],
          configDirs: [input.configDir],
          checkouts: input.checkouts,
        },
      );
      const sandboxRoots = [...new Set([...access.sandboxRoots, tmpRoot])];
      let setupDir: ReturnType<typeof createSetupDir> | null = null;
      let mcp: McpSandboxes | null = null;
      let yours: ReturnType<typeof launchYourMcpServers> | null = null;
      try {
        // A chat's terminal may read any of the project's checkouts: none is denied whole.
        setupDir = createSetupDir(
          input.filesRoot,
          input.setup,
          setupJudge(deps.home, { ...access, sandboxRoots }, deps, [
            ...input.checkouts,
            input.project.repoPath,
          ]),
          deps.home,
        );
        mcp = sandboxMcpServers({
          access,
          home: deps.home,
          tmpRoot,
          filesRoot: input.filesRoot,
          sandboxRoots,
          runtime: deps.runtime,
          env: input.env,
          copyId: input.copyId ?? null,
          copyName: deps.copyName ?? noCopyName,
          servers: input.projectStdio,
          ...(deps.log === undefined ? {} : { log: deps.log }),
          ...(deps.clock === undefined ? {} : { clock: deps.clock }),
        });
        yours = launchYourMcpServers({
          home: deps.home,
          filesRoot: input.filesRoot,
          laneWritable: laneWritableRoots({
            checkouts: [...input.checkouts, input.project.repoPath],
            worktreeBase: deps.worktreeRoot,
            notesFolders: deps.notesFolders?.() ?? [],
            sandboxTempRoots: laneRoots,
            systemTempRoots: SYSTEM_TEMP_ROOTS,
          }),
          servers: input.yourMcpServers,
        });
        const ownSetup = setupDir;
        const ownMcp = mcp;
        const ownYours = yours;
        return {
          setup: ownSetup.setup,
          yourMcpServers: ownYours.servers,
          projectMcpServers: ownMcp.servers,
          tempDirs: ownMcp.tempDirs,
          leftOut: [
            ...ownSetup.setup.leftOut,
            ...ownYours.leftOut,
            ...ownMcp.failures.map((f) => ({ what: f.name, why: f.message })),
          ],
          remove() {
            return removeAllAsync([
              () => ownMcp.dispose(),
              () => {
                ownYours.dispose();
              },
              () => {
                ownSetup.remove();
              },
            ]);
          },
        };
      } catch (error) {
        try {
          await removeAllAsync([
            () => mcp?.dispose(),
            () => {
              yours?.dispose();
            },
            () => {
              setupDir?.remove();
            },
          ]);
        } catch {
          // The error that stopped the takeover is the one to report.
        }
        throw error;
      }
    },
    async judgeSetup(project, setupInput, checkouts = [project.repoPath]) {
      const laneRoots = laneRootsOf({ ...deps, tmpRoot });
      const access = await projectAccess(
        { ...deps, tmpRoot, laneWritableRoots: laneRoots },
        { project, env: {}, rules: [], configDirs: [], checkouts },
      );
      const kept = keepSetup(setupInput, setupJudge(deps.home, access, deps), deps.home);
      return {
        loaded: {
          skills: kept.keptSkills.map((skill) => skill.name),
          plugins: kept.keptPlugins.map((plugin) => plugin.id),
        },
        leftOut: kept.leftOut,
      };
    },
  };
}
