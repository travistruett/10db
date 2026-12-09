import {
  ConversationItemKind,
  DeniedBy,
  JudgeKind,
  parseItemBody,
  SecondOpinionId,
  SecondOpinionInclude,
  SecondOpinionToolName,
  TrustSurface,
  type AccountId,
  type Effort,
  type ProjectId,
} from '@10db/contracts';
import { getProject, type ConversationRow } from '@10db/db';
import { pictureLimitsFor, type ExploreOwnerHooks, type ExploreStart } from '../conversation';
import type { StateStore } from '../events';
import type { Logger } from '../log';
import { trustSwitchesFor, warnInvalidTrust } from '../permissions';
import {
  judgeReviewerCall,
  type ShapeAccess,
  type ShapeLaunch,
  type ShapePrepared,
  type ShapePrepareInput,
} from '../shape';
import { buildTrustPolicy, sessionDevAccess } from '../trust';
import { repositoryRootOf } from './context-folder';
import type { SecondOpinionRuns } from './runs';
import { chatOfOpinion, readOpinion } from './store';

// A second opinion's reviewer as an owner of the explore engine: a read-only session on the account the builder
// picked, in a folder of its own (and the checkout only when Repository was ticked), that finishes with one tool.

/** The share of the context window past which a session would continue fresh; a run never gets near it. */
const FRESH_AT_CONTEXT_PCT = 70;

const READ_TOOLS: readonly string[] = ['Read', 'Grep', 'Glob'];
const FINISH_TOOL = `mcp__10db__${SecondOpinionToolName.Finish}`;
const NOTHING_TO_ASK =
  'A second-opinion reviewer asks nothing: it reads what it was sent and finishes.';

const SYSTEM_PROMPT = [
  "You are a reviewer giving a second opinion for 10db's builder, in a session apart from the one whose work you review.",
  `You read files and you write nothing. Your only 10db tool is ${SecondOpinionToolName.Finish}, called once at the end; you have no web, no agents and no other servers.`,
  'When you have Bash, it runs in a read-only sandbox: plain read-only commands such as ls, cat, grep, rg, find, head, tail, wc, git log, git show and git diff run; anything that writes, deletes or reaches the network is refused.',
].join('\n');

export interface SecondOpinionHooksDeps {
  readonly state: StateStore;
  readonly log: Logger;
  readonly mcp: { readonly url: string };
  readonly runs: Pick<SecondOpinionRuns, 'begin' | 'startFailed' | 'turnEnded' | 'stateChanged'>;
  readonly contextDir: (id: SecondOpinionId) => string;
  /** The checkout's secret files by real path: the reviewer's reads are judged against them. */
  readonly secretFiles: (root: string) => Promise<readonly string[]>;
  /** The launch on the account named, on the model and effort picked. */
  launch(
    projectId: ProjectId,
    accountId: AccountId | null,
    pick: { readonly model: string | null; readonly effort: Effort | null },
  ): ShapeLaunch;
  /** The read-only sandbox a session runs commands in; absent, the reviewer runs none. */
  readonly prepare?: (input: ShapePrepareInput) => Promise<ShapePrepared>;
}

/**
 * What a session's setup tells the reviewer: never the instructions it was prepared with, which join the
 * builder's own home instructions to the project's and would go to another vendor whatever is ticked. A
 * reviewer with the repository reads AGENTS.md itself. The setup's note is for a session with the checkout.
 */
export function reviewerSetup(
  prepared: Pick<ShapePrepared, 'note'> | null,
  repositoryTicked: boolean,
): { readonly instructions: null; readonly note: string | null } {
  return { instructions: null, note: repositoryTicked ? (prepared?.note ?? null) : null };
}

/** What the reviewer's reads and commands are judged against: its folder, and the root's secret files closed. */
export function reviewerAccess(
  base: ShapeLaunch['access'],
  dir: string,
  secretFiles: readonly string[],
  commands?: ShapeAccess['commands'],
): ShapeAccess {
  return {
    ...base,
    filesDir: dir,
    planFilesDir: dir,
    secretFiles: [...(base.secretFiles ?? []), ...secretFiles],
    agentModels: [],
    judge: JudgeKind.Rules,
    ...(commands === undefined ? {} : { commands }),
  };
}

export function secondOpinionHooks(deps: SecondOpinionHooksDeps): ExploreOwnerHooks {
  const { state } = deps;

  const opinionOf = (conv: ConversationRow) =>
    readOpinion(state.db, SecondOpinionId.parse(conv.ownerId));

  const describe = (conv: ConversationRow) => {
    const { body } = opinionOf(conv);
    const launch = deps.launch(conv.projectId, body.accountId, {
      model: body.model,
      effort: body.effort,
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
    const { launch: base } = describe(conv);
    // A run the daemon no longer holds (it restarted mid-run) starts no session.
    const opinion = deps.runs.begin(conv.id, start.sessionId);
    const project = getProject(state.db, conv.projectId);
    const chat = chatOfOpinion(state.db, opinionOf(conv).conversationId);
    const dir = deps.contextDir(opinion.id);
    const root = repositoryRootOf(state.db, chat, opinion, dir);
    // With Repository unticked the reviewer's root is its own folder, and the checkout is denied to it.
    const launch: ShapeLaunch = { ...base, cwd: root, access: { ...base.access, checkout: root } };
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
            resumeProviderSessionId: start.resume,
            planFiles: dir,
            ...(root === project.repoPath ? {} : { checkout: root }),
            // Unticked, the sandbox roots at the context folder, which is no repository.
            ...(root === dir ? { repository: false } : {}),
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
      const commands = prepared?.commands;
      const setup = reviewerSetup(
        prepared,
        opinion.include.includes(SecondOpinionInclude.Repository),
      );
      const access = reviewerAccess(launch.access, dir, await deps.secretFiles(root), commands);
      const policy = buildTrustPolicy({
        surface: TrustSurface.Chat,
        projectName: project.name,
        checkout: launch.cwd,
        // A read-only reviewer is told nothing of the project's gate or standing approvals.
        gateCommand: null,
        liveSystems: [],
        switches: trustSwitchesFor(state.db, project.id, warnInvalidTrust(deps.log)),
        grants: [],
        yourMcpServers: [],
        claudeConnectors: false,
        devAccess: {
          ...sessionDevAccess(project, {
            sandboxed: (prepared?.sandbox ?? null) !== null,
            writes: false,
          }),
          compose: null,
        },
        precedents: [],
      });
      return {
        spec: {
          sessionId: start.sessionId,
          conversationId: conv.id,
          policy,
          profile: {
            kind: 'explore',
            judge: JudgeKind.Rules,
            systemPrompt: SYSTEM_PROMPT,
            tools: commands === undefined ? READ_TOOLS : [...READ_TOOLS, 'Bash'],
            allowedTools: [...READ_TOOLS, FINISH_TOOL],
            disallowedTools: [],
            agents: {},
          },
          cwd: launch.cwd,
          instructions: setup.instructions,
          prompt: [setup.note, start.first.text]
            .filter((part): part is string => part !== null && part !== '')
            .join('\n\n'),
          model: launch.model,
          effort: launch.effort,
          // Ask Again continues the reviewer's own thread.
          resumeProviderSessionId: start.resume,
          env: launch.env,
          account: launch.account,
          webSearch: 'disabled',
          mcp: { url: deps.mcp.url, token: start.mcpToken, toolTimeoutMs: 60_000 },
          hookWaitMs: 60_000,
          sandbox: prepared?.sandbox ?? null,
          projectMcpServers: {},
          yourMcpServers: {},
          claudeConnectors: false,
          canUseTool: () =>
            Promise.resolve({ behavior: 'deny', message: NOTHING_TO_ASK, by: DeniedBy.TenDb }),
          preToolUse: (req) =>
            judgeReviewerCall(
              {
                toolName: req.toolName,
                toolInput: req.input,
                agentId: req.agentId,
                agentType: req.agentType,
                cwd: req.cwd,
              },
              access,
              FINISH_TOOL,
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

    // The reviewer's session is the picked account's, not the project's: its row, limits and capabilities follow.
    account: (conv) => opinionOf(conv).body.accountId,

    digest: () => '',
    keepsResume: () => true,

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
