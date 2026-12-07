import {
  ConversationItemKind,
  DeniedBy,
  JudgeKind,
  parseItemBody,
  Provider,
  RadarToolName,
  ResearchSearchMode,
  ResearchRunId,
  ResearchTrigger,
  TrustSurface,
  type AccountId,
  type ProjectId,
} from '@10db/contracts';
import {
  getProject,
  getResearchTopic,
  listPrecedents,
  markResearchRunRunning,
  requireResearchRun,
  type ConversationRow,
} from '@10db/db';
import { pictureLimitsFor, type ExploreOwnerHooks, type ExploreStart } from '../conversation';
import type { Clock } from '../clock';
import type { StateStore } from '../events';
import { createHookJudge, createLimitNotes } from '../inbox';
import type { Judge } from '../judge';
import type { Git } from '../git';
import type { Logger } from '../log';
import { trustSwitchesFor, warnInvalidTrust } from '../permissions';
import type { GuardVerdict } from '../guard';
import { capabilitiesOf, type JudgedCallRequest } from '../sessions';
import type { ShapeAccess, ShapeLaunch, ShapePrepared, ShapePrepareInput } from '../shape';
import { buildTrustPolicy, precedentLines, sessionDevAccess } from '../trust';
import { radarAccountOf } from './account';
import type { RadarPick } from './launch';
import { collectBaseline, readWorkingOn, renderBaselines } from './baseline';
import { radarMessage } from './first-message';
import { judgeRadarCall } from './judge-call';
import { radarKnowledge } from './knowledge-text';
import type { RadarRuns } from './runs';
import { searchModeOf } from './search-mode';
import { releaseLines, topicBriefText, topicHistoryText } from './topic-message';

// A Radar run as an owner of the explore engine: a session of its own on the first chosen project's account
// and checkout, read-only, that reads the project and the web and calls file_report once.

/** The share of the context window past which a session would continue fresh; a run never gets near it. */
const FRESH_AT_CONTEXT_PCT = 70;

const NOTHING_TO_ASK = 'A Radar run asks nothing: it reads, searches and files one report.';

const SYSTEM_PROMPT = [
  "You are 10db's research analyst. You check what the builder gives you against their own projects and file one report of what is worth doing.",
  'You read files and the web; you write nothing. Your only write is file_report, called once.',
].join('\n');

const READ_TOOLS = ['Read', 'Grep', 'Glob', 'ToolSearch'] as const;

export interface RadarHooksDeps {
  readonly state: StateStore;
  readonly log: Logger;
  readonly clock: Clock;
  /** 10db's judge, which reads a Codex run's web calls; absent, they are refused. */
  readonly judge?: Judge;
  readonly git: Pick<Git, 'fileAt' | 'folderAt'>;
  readonly mcp: { readonly url: string };
  readonly runs: Pick<RadarRuns, 'startFailed' | 'turnEnded' | 'stateChanged' | 'usage'>;
  /** The launch on the account named, else the project's, on the model and effort picked, else the chat default. */
  launch(projectId: ProjectId, accountId: AccountId | null, pick: RadarPick): ShapeLaunch;
  /** A folder a run's files belong in; never read by a session, only named. */
  filesDir(runId: ResearchRunId): string;
  /** The read-only sandbox a session runs commands in; absent, a Codex run reads nothing. */
  readonly prepare?: (input: ShapePrepareInput) => Promise<ShapePrepared>;
}

const WEB_TOOLS: ReadonlySet<string> = new Set(['WebSearch', 'WebFetch']);

/**
 * Whether a run on the harness reads and runs commands through its own shell, under 10db's guard by name, and
 * whether 10db judges its web calls itself because auto mode doesn't. A new harness defines both here. Not
 * `capabilities.judge`: that would also install the web judge on a Claude model auto mode doesn't judge.
 */
function radarWaysOf(harness: Provider): {
  readonly ownShell: boolean;
  readonly webJudge: boolean;
} {
  switch (harness) {
    case Provider.Claude:
      return { ownShell: false, webJudge: false };
    case Provider.Codex:
      return { ownShell: true, webJudge: true };
  }
}

/**
 * 10db's judge for a Codex run's web calls, which the shape check let through: a page's address or a query can
 * carry the project's data out. Claude's runs have auto mode's classifier for this. Any other call is allowed
 * here, having passed `judgeRadarCall`; with no judge, or one that cannot answer, a web call is refused.
 */
function webJudge(
  deps: RadarHooksDeps,
  projectId: ProjectId,
  policy: ReturnType<typeof buildTrustPolicy>,
  access: ShapeAccess,
  checkout: string,
): (req: JudgedCallRequest) => Promise<GuardVerdict> {
  const unavailable: GuardVerdict = {
    decision: 'deny',
    reason: "10db's judge is not available, so this run's web call was refused.",
  };
  const { judge } = deps;
  if (judge === undefined)
    return (req) =>
      Promise.resolve(WEB_TOOLS.has(req.toolName) ? unavailable : { decision: 'allow' });
  const judged = createHookJudge(
    { judge, state: deps.state, logger: deps.log },
    {
      projectId,
      workstreamId: null,
      taskId: null,
      fastPath: {
        checkout,
        tmpDir: checkout,
        secretFiles: access.secretFiles ?? [],
        preExisting: [],
        setupReads: [],
      },
      policy,
      allowLines: () => [],
      builderNotes: [],
      judgeNow: () => JudgeKind.Tendb,
      coveredByBuilderRule: () => false,
      floorVerdict: () => unavailable,
      readCommitted: null,
      skips: null,
      limits: createLimitNotes(),
      onFloor: (detail) => {
        deps.log.warn({ detail }, "10db's judge could not read a Radar run's web call");
      },
      precedents: () => [],
      inCopy: false,
      onPrecedentPaused: () => undefined,
      onPrecedentChanged: () => undefined,
      clock: deps.clock,
    },
  );
  return (req) =>
    WEB_TOOLS.has(req.toolName) ? judged(req) : Promise.resolve({ decision: 'allow' });
}

export function radarHooks(deps: RadarHooksDeps): ExploreOwnerHooks {
  const { state } = deps;

  const describe = (conv: ConversationRow) => {
    const run = requireResearchRun(state.db, ResearchRunId.parse(conv.ownerId));
    const launch = deps.launch(conv.projectId, radarAccountOf(state.db, run), {
      model: run.model,
      effort: run.effort,
    });
    return {
      launch,
      view: {
        model: launch.modelId,
        label: launch.modelId,
        launchId: launch.model,
        effort: launch.effort,
      },
    };
  };

  const build = async (
    conv: ConversationRow,
    start: ExploreStart,
  ): Promise<Awaited<ReturnType<ExploreOwnerHooks['spec']>>> => {
    const run = requireResearchRun(state.db, ResearchRunId.parse(conv.ownerId));
    const { launch } = describe(conv);
    const projects = run.projectIds.map((id) => getProject(state.db, id));
    const first = getProject(state.db, conv.projectId);
    const capabilities = capabilitiesOf(launch.account, launch.modelId);
    const switches = trustSwitchesFor(state.db, first.id, warnInvalidTrust(deps.log));
    const mode = searchModeOf(capabilities, launch.account.kind, switches.web);
    const ending = new AbortController();
    const prepared =
      deps.prepare === undefined
        ? null
        : await deps.prepare({
            projectId: conv.projectId,
            conversationId: conv.id,
            sessionId: start.sessionId,
            harness: launch.account.harness,
            env: launch.env,
            resumeProviderSessionId: null,
            signal: ending.signal,
            observer: start.observer,
          });
    let released: Promise<void> | null = null;
    const release = (): Promise<void> => {
      released ??= (async () => {
        ending.abort();
        await prepared?.release();
      })();
      return released;
    };
    try {
      const topic = run.topicId === null ? null : getResearchTopic(state.db, run.topicId);
      const baselines = await Promise.all(
        projects.map(async (p) => ({
          ...(await collectBaseline(deps.git, p, topic?.reads ?? [])),
          workingOn: readWorkingOn(state.db, p.id),
        })),
      );
      state.write((ctx) => {
        markResearchRunRunning(ctx, run.id, {
          conversationId: conv.id,
          accountId: launch.account.accountId,
          searchMode: mode,
        });
      });
      const commands = prepared?.commands;
      const access: ShapeAccess = {
        ...launch.access,
        filesDir: deps.filesDir(run.id),
        agentModels: [],
        ...(commands === undefined ? {} : { commands }),
      };
      const policy = buildTrustPolicy({
        surface: TrustSurface.Chat,
        projectName: first.name,
        checkout: launch.cwd,
        gateCommand: first.gateCommand,
        liveSystems: [],
        switches,
        grants: [],
        yourMcpServers: [],
        claudeConnectors: false,
        // The session only reads, so Docker is closed to it and no compose service is named.
        devAccess: {
          ...sessionDevAccess(first, {
            sandboxed: (prepared?.sandbox ?? null) !== null,
            writes: false,
          }),
          compose: null,
        },
        precedents: precedentLines(listPrecedents(state.db, first.id), false),
      });
      const web =
        mode === ResearchSearchMode.Web
          ? ['WebSearch', 'WebFetch']
          : mode === ResearchSearchMode.FetchOnly
            ? ['WebFetch']
            : [];
      const ways = radarWaysOf(launch.account.harness);
      const codexShell = ways.ownShell && commands !== undefined;
      const prompt = [
        start.first.text,
        ...(prepared?.note == null ? [] : [prepared.note]),
        radarMessage({
          input: run.input,
          baselines: renderBaselines(baselines),
          knowledge: radarKnowledge(state.db, projects),
          searchMode: mode,
          workingIn: first.name,
          readsByName: codexShell,
          ...(topic === null
            ? {}
            : {
                topic: {
                  brief: [topicBriefText(topic), ...releaseLines(run, topic)].join('\n\n'),
                  history: topicHistoryText(state.db, topic),
                },
              }),
        }),
      ].join('\n\n');
      return {
        spec: {
          sessionId: start.sessionId,
          conversationId: conv.id,
          policy,
          profile: {
            kind: 'explore',
            judge: capabilities.judge,
            systemPrompt: SYSTEM_PROMPT,
            tools: [...READ_TOOLS, ...web, ...(codexShell ? ['Bash'] : [])],
            // The web tools stay out: an allow rule would approve a call before auto mode's classifier saw it.
            allowedTools: ['Read', 'Grep', 'Glob', `mcp__10db__${RadarToolName.FileReport}`],
            disallowedTools: [],
            agents: {},
          },
          cwd: launch.cwd,
          instructions: null,
          prompt,
          model: launch.model,
          effort: launch.effort,
          resumeProviderSessionId: null,
          env: launch.env,
          account: launch.account,
          // Codex's web tool is shape-checked and judged by 10db's judge through the hook; only a search Codex runs itself, outside the hook, is not.
          webSearch: mode === ResearchSearchMode.CodexLive ? 'live' : 'disabled',
          mcp: { url: deps.mcp.url, token: start.mcpToken, toolTimeoutMs: 60_000 },
          hookWaitMs: 60_000,
          sandbox: prepared?.sandbox ?? null,
          projectMcpServers: {},
          yourMcpServers: {},
          claudeConnectors: false,
          canUseTool: () =>
            Promise.resolve({ behavior: 'deny', message: NOTHING_TO_ASK, by: DeniedBy.TenDb }),
          ...(ways.webJudge
            ? { judgeCall: webJudge(deps, first.id, policy, access, launch.cwd) }
            : {}),
          preToolUse: (req) =>
            judgeRadarCall(
              {
                toolName: req.toolName,
                toolInput: req.input,
                agentId: req.agentId,
                agentType: req.agentType,
                cwd: req.cwd,
              },
              access,
              mode,
            ),
        },
        limits: pictureLimitsFor(launch.account.kind, {
          accountId: launch.account.accountId,
          launchId: launch.model,
        }),
        expiresAt: prepared?.credentialsExpireAt ?? null,
        accountId: launch.account.accountId,
        model: launch.modelId,
        release,
        track: (pid) => {
          prepared?.trackProcesses(pid);
        },
        usage: (usage) => {
          deps.runs.usage(conv.id, usage);
        },
      };
    } catch (error) {
      await release();
      throw error;
    }
  };

  return {
    freshAtContextPct: FRESH_AT_CONTEXT_PCT,

    async spec(conv, start) {
      try {
        return await build(conv, start);
      } catch (error) {
        deps.runs.startFailed(conv.id, error instanceof Error ? error.message : String(error));
        throw error;
      }
    },

    describeModel(conv) {
      try {
        return describe(conv).view;
      } catch (error) {
        deps.runs.startFailed(conv.id, error instanceof Error ? error.message : String(error));
        throw error;
      }
    },

    account: (conv) =>
      radarAccountOf(state.db, requireResearchRun(state.db, ResearchRunId.parse(conv.ownerId))),

    // A scheduled run is 10db's own work, which the account's daily ceiling holds and counts.
    selfStarted: (conv) =>
      requireResearchRun(state.db, ResearchRunId.parse(conv.ownerId)).trigger ===
      ResearchTrigger.Scheduled,

    // A run is told what it reads in its first message, so there is nothing to carry over.
    digest: () => '',
    keepsResume: () => false,

    outgoing(_conv, item) {
      const text =
        item.kind === ConversationItemKind.Message ? parseItemBody(item.kind, item.body).text : '';
      return { text, images: [], blocks: [], sent: () => undefined };
    },

    onTurnEnded(conv, end) {
      deps.runs.turnEnded(conv, end);
      return Promise.resolve();
    },

    onState(conv, to) {
      deps.runs.stateChanged(conv, to);
    },
  };
}
