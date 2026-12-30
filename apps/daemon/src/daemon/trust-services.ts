import {
  ConflictError,
  projectHarness,
  InvalidError,
  JudgeDecision,
  NotFoundError,
  YourMcpServerState,
  YourMcpSource,
  type LiveSystemsDto,
  type ProjectId,
  type ProjectTrustDto,
  type SetupPreviewDto,
  type TrustOverrides,
  type TrustSettingsDto,
  type TrustSwitches,
  type TrustSwitchKey,
} from '@10db/contracts';
import {
  deleteTrustGrant,
  getAccountRow,
  getProject,
  listActiveProjects,
  listProjects,
  listTrustGrants,
} from '@10db/db';
import type { ApiServices } from '../api';
import { allCheckouts } from '../delivery';
import { notesFolderPaths } from '../projects';
import { HARNESS_TRAITS, usesClaudeAiConnectors } from '../environment';
import type { StateStore } from '../events';
import type { Judge } from '../judge';
import {
  approveMcpServer,
  appTrustSwitches,
  askAgainHook,
  AskAgainOutcome,
  hookApprovals,
  keptOffHooks,
  mcpApprovals,
  projectTrustOverrides,
  revokeHook,
  setAppTrustSwitches,
  setProjectTrustOverrides,
  trustSwitchesFor,
  warnInvalidTrust,
} from '../permissions';
import {
  laneWritableRoots,
  SYSTEM_TEMP_ROOTS,
  type LaneSandbox,
  type SetupInput,
} from '../sandbox';
import { repoTurnsConnectorsOff, type AgentAdapter } from '../sessions';
import {
  findBuilderSkills,
  InstalledPluginsError,
  isExpectedReason,
  planSessionSetup,
  planYourMcp,
  readInstalledPlugins,
  readYourMcpConfig,
  yourMcpForSession,
  yourMcpServerDtos,
  type InstalledPlugin,
  type YourMcpPlan,
} from '../session-setup';
import type { PrecedentService } from '../inbox';
import { projectLiveSystems, setProjectLiveSystems } from '../trust';
import { accountJudges } from './account-judges';
import type { ProjectMcpServers } from './connect-service';

export type TrustServices = Pick<
  ApiServices,
  | 'trustSettings'
  | 'setTrustSwitches'
  | 'approveYourMcpServer'
  | 'projectTrust'
  | 'setProjectTrust'
  | 'revokeProjectHook'
  | 'askAgainHook'
  | 'liveSystems'
  | 'setLiveSystems'
  | 'trustGrants'
  | 'removeTrustGrant'
  | 'precedents'
  | 'answerPrecedents'
  | 'patchPrecedent'
>;

/** Claude Code's installed plugins; a list it can't read lists none here, as a session loads none. */
function installedPlugins(home: string): InstalledPlugin[] {
  try {
    return readInstalledPlugins(home);
  } catch (error) {
    if (error instanceof InstalledPluginsError) return [];
    throw error;
  }
}

/** A project skill's name, as Claude Code names it: `project:<folder>`. */
function projectSkills(files: readonly { readonly relative: string }[]): string[] {
  const names = new Set(
    files.flatMap((file) => {
      const [top, name] = file.relative.split('/');
      return top === 'skills' && name !== undefined ? [`project:${name}`] : [];
    }),
  );
  return [...names].sort();
}

/**
 * The switch an item the sandbox left out came from, read off what it names: a plugin by its id, a project
 * copy by its path under the checkout, a skill by its folder under the builder's home.
 */
function refusedFrom(what: string, input: SetupInput): TrustSwitchKey | null {
  if (input.plugins.some((plugin) => plugin.id === what)) return 'yourPlugins';
  if (input.projectFiles.some((file) => file.source === what)) return 'projectSkills';
  return what.startsWith('~/') ? 'yourSkills' : null;
}

/**
 * Settings › Trust (trust spec §9): the app-wide switches, each project's overrides, and what would come
 * along into a project's next session, judged as a session's setup is but writing nothing.
 */
export function createTrustServices(deps: {
  readonly state: StateStore;
  /** The builder's home, the same one sessions read their setup from. */
  readonly builderHome: string;
  /** The roots lanes write outside the registered checkouts: the worktree root and the lane temp roots. */
  readonly laneWritableRoots: readonly string[];
  /** The folder worktrees are made in, whole: a lane can write anywhere in it. */
  readonly worktreeBase: string;
  /** The login shell's own `CLAUDE_CONFIG_DIR` and `CODEX_HOME`, which 10db's servers list doesn't follow. */
  readonly login: {
    readonly configDir: () => string | null;
    readonly codexHome: () => string | null;
  };
  /** Judges the preview's real paths; null (no sandbox) shows the plan alone. */
  readonly laneSandbox: LaneSandbox | null;
  /** Says what judges each account's calls. */
  readonly adapter: Pick<AgentAdapter, 'capabilities' | 'cachedConnectorNames'>;
  /** Says whether 10db's judge can answer, for the accounts it judges. */
  readonly judge: Pick<Judge, 'ready'>;
  /** Told each stored switch that reads as off for not being a shape 10db reads. */
  readonly log: { warn(fields: object, message: string): void };
  /** The login environment without billing switches, as sessions expand `${VAR}` in a server's entry from it. */
  readonly loginEnv: () => Readonly<Record<string, string>>;
  /** Standing approvals: the project's list, the proposal card's answer, and a row's change. */
  readonly precedents: Pick<PrecedentService, 'list' | 'answer' | 'patch'>;
}): TrustServices & {
  /** The builder's servers as a session on the app-wide switches would plan them. */
  readonly appMcpPlan: () => YourMcpPlan;
  /** The app-wide plan, then each project's plan whose trust overrides could make it differ, read now. */
  readonly signInPlans: () => readonly YourMcpPlan[];
  /** The builder's servers as a project's sessions would see them, on its effective switches, read now. */
  readonly projectMcpServers: (projectId: ProjectId) => ProjectMcpServers;
  /** The claude.ai connectors a project's sessions leave out, read now. */
  readonly connectorsOff: (projectId: ProjectId) => readonly string[];
} {
  const db = deps.state.db;
  const onInvalid = warnInvalidTrust(deps.log);

  /** Every root a lane can write, as the launch judges it: the readers of the builder's config use the same list. */
  const writableRoots = () =>
    laneWritableRoots({
      checkouts: allCheckouts(db),
      worktreeBase: deps.worktreeBase,
      notesFolders: notesFolderPaths(db, deps.builderHome),
      sandboxTempRoots: deps.laneWritableRoots,
      systemTempRoots: SYSTEM_TEMP_ROOTS,
    });

  /** The builder's servers, read now: from their files and the plugins a session would load. */
  const yourServers = (switches: TrustSwitches) => {
    const roots = writableRoots();
    const plugins = switches.yourPlugins
      ? installedPlugins(deps.builderHome).filter(
          (plugin) => switches.plugins[plugin.id] ?? plugin.enabledInClaude,
        )
      : [];
    const { entries, fileProblems } = readYourMcpConfig({
      home: deps.builderHome,
      laneWritable: roots.map((root) => root.path),
      plugins,
    });
    const approvals = mcpApprovals(db, () => {
      deps.log.warn({}, 'the stored MCP approvals are not a shape 10db reads, so none holds');
    });
    const servers = yourMcpServerDtos({
      entries,
      switches,
      approvals,
      home: deps.builderHome,
      laneWritable: roots,
    });
    return { servers, fileProblems, entries, approvals };
  };

  /** The builder's servers planned on a project's effective switches, read now. */
  const projectPlan = (projectId: ProjectId) => {
    const switches = trustSwitchesFor(db, projectId, onInvalid);
    const read = yourServers(switches);
    const plan = planYourMcp({
      entries: read.entries,
      switches,
      approvals: read.approvals,
      projectServerNames: [],
      loginEnv: deps.loginEnv(),
      localBinding: getProject(db, projectId).sandboxLoopback,
    });
    return { ...read, switches, plan };
  };

  const projectMcpServers = (projectId: ProjectId): ProjectMcpServers => {
    const { switches, servers, entries, plan } = projectPlan(projectId);
    const used = new Set(entries.flatMap((e) => (e.pluginId === null ? [] : [e.pluginId])));
    const off = installedPlugins(deps.builderHome).filter((plugin) => !used.has(plugin.id));
    const offEntries =
      off.length === 0
        ? []
        : readYourMcpConfig({
            home: deps.builderHome,
            laneWritable: writableRoots().map((root) => root.path),
            plugins: off,
          }).entries;
    return {
      servers,
      on: switches.yourMcpServers,
      offPluginServers: offEntries.flatMap((entry) => {
        const plugin = off.find((p) => p.id === entry.pluginId);
        return plugin === undefined ||
          entry.declared === null ||
          entry.declared.transport === 'stdio'
          ? []
          : [{ pluginName: plugin.name, url: entry.declared.url }];
      }),
      loaded: Object.fromEntries(
        Object.entries(plan.remote).map(([name, remote]) => [name, remote.key]),
      ),
    };
  };

  const appMcpPlan = (): YourMcpPlan => {
    const switches = appTrustSwitches(db, onInvalid);
    const { entries, approvals } = yourServers(switches);
    return planYourMcp({
      entries,
      switches,
      approvals,
      projectServerNames: [],
      loginEnv: deps.loginEnv(),
      localBinding: listProjects(db).some((project) => project.sandboxLoopback),
    });
  };

  // A project without overrides plans as the app does, so only the projects with some are read again.
  // An archived project starts no session, so its override adds no row.
  const signInPlans = (): readonly YourMcpPlan[] => [
    appMcpPlan(),
    ...listActiveProjects(db)
      .filter((project) => Object.keys(projectTrustOverrides(db, project.id, onInvalid)).length > 0)
      .map((project) => projectPlan(project.id).plan),
  ];

  /** Said above the servers when the builder's shell points Claude Code or Codex somewhere else. */
  const mcpNotice = (): string | null => {
    const lines = [
      ...(deps.login.configDir() === null
        ? []
        : [
            'Your shell sets CLAUDE_CONFIG_DIR. 10db reads your servers from ~/.claude.json, not from there.',
          ]),
      ...(deps.login.codexHome() === null
        ? []
        : [
            'Your shell sets CODEX_HOME. 10db reads your servers from ~/.codex/config.toml, not from there.',
          ]),
    ];
    return lines.length === 0 ? null : lines.join(' ');
  };

  /** The builder's skill folders by name, whatever their switches. */
  const builderSkillFolders = (): string[] =>
    findBuilderSkills(deps.builderHome, () => true).folders.map((s) => s.name);

  const trustSettings = async (): Promise<TrustSettingsDto> => {
    const switches = appTrustSwitches(db, onInvalid);
    const tendbReady = await deps.judge.ready(JudgeDecision.CrossesLimit);
    const { servers, fileProblems } = yourServers(switches);
    const notice = [
      mcpNotice(),
      ...fileProblems.map((problem) => `${problem.what}: ${problem.why}`),
    ]
      .filter((line) => line !== null)
      .join(' ');
    return {
      tendbReady,
      switches,
      plugins: installedPlugins(deps.builderHome).map((plugin) => ({
        id: plugin.id,
        name: plugin.name,
        version: plugin.version,
        enabledInClaude: plugin.enabledInClaude,
        on: switches.yourPlugins && (switches.plugins[plugin.id] ?? plugin.enabledInClaude),
      })),
      judges: accountJudges(db, deps.adapter),
      skills: builderSkillFolders(),
      mcpServers: servers,
      mcpNotice: notice === '' ? null : notice,
    };
  };

  const preview = async (
    projectId: ProjectId,
    switches: TrustSwitches,
  ): Promise<SetupPreviewDto> => {
    const project = getProject(db, projectId);
    const checkouts = allCheckouts(db);
    const plan = planSessionSetup({
      home: deps.builderHome,
      checkout: project.repoPath,
      switches,
      laneWritable: writableRoots().map((root) => root.path),
      scope: null,
    });
    const judged =
      deps.laneSandbox === null
        ? {
            loaded: {
              skills: plan.input.skills.map((skill) => skill.name),
              plugins: plan.input.plugins.map((plugin) => plugin.id),
            },
            leftOut: [],
          }
        : await deps.laneSandbox.judgeSetup(project, plan.input, checkouts);
    // A harness that inlines skills gets a plugin's skills and commands as text, so the preview names them alone.
    const skillsOnly =
      HARNESS_TRAITS[projectHarness(project, getAccountRow(db, project.accountId))].skills ===
      'inline';
    const planned = plan.leftOut.map((item) => ({
      what: item.what,
      why: item.why,
      from: item.from ?? null,
      expected: item.expected ?? false,
    }));
    const refused = judged.leftOut.map((item) => ({
      ...item,
      from: refusedFrom(item.what, plan.input),
      expected: isExpectedReason(item.why),
    }));
    return {
      skills: [
        ...judged.loaded.skills.map((what) => ({ what, from: 'yourSkills' as const })),
        ...projectSkills(plan.input.projectFiles).map((what) => ({
          what,
          from: 'projectSkills' as const,
        })),
      ],
      plugins: judged.loaded.plugins.map((id) => ({
        what: skillsOnly ? `${id} (its skills and commands)` : id,
        from: 'yourPlugins' as const,
      })),
      leftOut: [...planned, ...refused],
    };
  };

  /** The project's account as its connectors are read, or null when it has none. */
  const connectorAccount = (projectId: ProjectId) => {
    const project = getProject(db, projectId);
    const account = getAccountRow(db, project.accountId);
    const harness = projectHarness(project, account);
    if (!usesClaudeAiConnectors(harness, account.kind)) return null;
    return { id: account.id, kind: account.kind, harness };
  };

  /** The connectors the project's account last read; null on an account that has none or before a read. */
  const connectorNames = (projectId: ProjectId): string[] | null => {
    const account = connectorAccount(projectId);
    if (account === null) return null;
    const names = deps.adapter.cachedConnectorNames?.(account);
    return names === undefined || names === null ? null : [...names].sort();
  };

  /** Those of `names` the builder's Claude Code has off for the project. */
  const offInClaude = (projectId: ProjectId, names: readonly string[]): string[] => {
    if (names.length === 0) return [];
    const off = new Set(
      readYourMcpConfig({
        home: deps.builderHome,
        laneWritable: writableRoots().map((root) => root.path),
        plugins: [],
        projectPath: getProject(db, projectId).repoPath,
      }).connectorsOffInClaude,
    );
    return names.filter((name) => off.has(name));
  };

  const projectTrust = async (projectId: ProjectId): Promise<ProjectTrustDto> => {
    const { repoPath } = getProject(db, projectId);
    const connectors = connectorNames(projectId);
    const effective = trustSwitchesFor(db, projectId, onInvalid);
    const approved = hookApprovals(db, projectId, (stored) => {
      deps.log.warn(
        { projectId, stored },
        'the stored hook approvals are not a shape 10db reads, so none holds',
      );
    });
    const keptOff = keptOffHooks(db, projectId, (stored) => {
      deps.log.warn(
        { projectId, stored },
        'the stored kept-off hooks are not a shape 10db reads, so their sessions ask again',
      );
    });
    return {
      overrides: projectTrustOverrides(db, projectId, onInvalid),
      effective,
      preview: await preview(projectId, effective),
      skills: builderSkillFolders(),
      connectors,
      connectorsOffInClaude: offInClaude(projectId, connectors ?? []),
      connectorsOffByRepo: connectorAccount(projectId) !== null && repoTurnsConnectorsOff(repoPath),
      approvedHooks: [...approved].map(([hash, hook]) => ({ hash, ...hook })),
      keptOffHooks: [...keptOff].map(([hash, hook]) => ({
        hash,
        ...hook,
        approved: approved.has(hash),
      })),
    };
  };

  const liveSystems = (projectId: ProjectId): LiveSystemsDto => {
    getProject(db, projectId);
    return {
      liveSystems: projectLiveSystems(db, projectId, (stored) => {
        deps.log.warn(
          { projectId, stored },
          'the stored live systems are not a list 10db reads, so it reads none',
        );
      }),
    };
  };

  /** As a session plans them; no server or plugin of the builder's bears on the list. */
  const connectorsOff = (projectId: ProjectId): readonly string[] =>
    yourMcpForSession({
      db,
      home: deps.builderHome,
      projectId,
      projectServerNames: [],
      loginEnv: {},
      laneWritable: writableRoots().map((root) => root.path),
      localBinding: false,
      plugins: [],
      onInvalid: (stored) => {
        deps.log.warn(
          { stored },
          'a stored MCP approvals or switch value is not a shape 10db reads',
        );
      },
    }).connectorsOff;

  return {
    appMcpPlan,
    signInPlans,
    projectMcpServers,
    connectorsOff,
    trustSettings,
    async setTrustSwitches(switches) {
      deps.state.write((ctx) => {
        setAppTrustSwitches(ctx, switches);
      });
      return trustSettings();
    },
    async approveYourMcpServer(input) {
      const switches = appTrustSwitches(db, onInvalid);
      const server = yourServers(switches).servers.find((s) => s.key === input.key);
      // The page showed a config that is gone or changed since: nothing is stored.
      if (server?.configHash !== input.configHash)
        throw new ConflictError('This server changed since the page loaded. Review it again.');
      if (server.source === YourMcpSource.Plugin)
        throw new InvalidError("A plugin's servers come with the plugin.");
      if (server.state === YourMcpServerState.LeftOut)
        throw new ConflictError(server.reason ?? "10db can't run this server.");
      deps.state.write((ctx) => {
        approveMcpServer(ctx, input.key, input.configHash);
      });
      return trustSettings();
    },
    projectTrust,
    async setProjectTrust(projectId, overrides: TrustOverrides) {
      getProject(db, projectId);
      deps.state.write((ctx) => {
        setProjectTrustOverrides(ctx, projectId, overrides);
      });
      return projectTrust(projectId);
    },
    async revokeProjectHook(projectId, hash) {
      getProject(db, projectId);
      const revoked = deps.state.write((ctx) => revokeHook(ctx, projectId, hash));
      if (!revoked) throw new NotFoundError('approved hook', hash);
      return projectTrust(projectId);
    },
    async askAgainHook(projectId, hash) {
      getProject(db, projectId);
      const outcome = deps.state.write((ctx) => askAgainHook(ctx, projectId, hash));
      switch (outcome) {
        case AskAgainOutcome.Missing:
          throw new NotFoundError('kept-off hook', hash);
        case AskAgainOutcome.Approved:
          throw new ConflictError(
            "This hook is approved too. Remove the hook's approval first, then Ask Again.",
          );
        case AskAgainOutcome.Removed:
          return projectTrust(projectId);
      }
    },
    liveSystems,
    setLiveSystems(projectId, input) {
      getProject(db, projectId);
      deps.state.write((ctx) => {
        setProjectLiveSystems(ctx, projectId, input.liveSystems);
      });
      return liveSystems(projectId);
    },
    trustGrants(projectId) {
      getProject(db, projectId);
      return listTrustGrants(db, projectId);
    },
    removeTrustGrant(projectId, grantId) {
      getProject(db, projectId);
      const removed = deps.state.write((ctx) => deleteTrustGrant(ctx, projectId, grantId));
      if (!removed) throw new NotFoundError('grant', grantId);
    },
    precedents: (projectId) => deps.precedents.list(projectId),
    answerPrecedents: (projectId, answer) => deps.precedents.answer(projectId, answer),
    patchPrecedent: (projectId, id, change) => deps.precedents.patch(projectId, id, change),
  };
}
