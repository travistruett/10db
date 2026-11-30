import {
  ConversationItemKind,
  DeniedBy,
  JudgeKind,
  parseItemBody,
  TrustSurface,
  type Effort,
  type ProjectId,
  type ShapeId,
} from '@10db/contracts';
import { getProject, getShape, listPrecedents, type ConversationRow } from '@10db/db';
import { pictureLimitsFor, type ExploreOwnerHooks, type ExploreStart } from '../conversation';
import type { StateStore } from '../events';
import type { Logger } from '../log';
import { trustSwitchesFor, warnInvalidTrust } from '../permissions';
import { buildTrustPolicy, precedentLines, sessionDevAccess } from '../trust';
import { judgeReviewerCall, type ShapeAccess } from './confinement';
import { reviewerSystemPrompt, SHAPE_REVIEWER_TOOLS } from './policy';
import type { ReviewerRuns } from './reviewer-runs';
import { parseReviewerOwnerId } from './reviewer-slot';
import type { ShapeLaunch, ShapePrepared, ShapePrepareInput } from './session-launch';

// A Plan's reviewer as an owner of the explore engine, where the account's sessions run no subagents: a
// session of its own on the plan's account, model and effort, in the plan's read-only sandbox, that reads the
// project and calls report_finding and nothing else of 10db's. Its first message is the run's brief.

/** The share of the context window past which a session would continue fresh; a run never gets near it. */
const FRESH_AT_CONTEXT_PCT = 70;

/** The read tools every reviewer has; Bash joins them in the sandbox. */
const READ_TOOLS: readonly string[] = ['Read', 'Grep', 'Glob'];

const NOTHING_TO_ASK = 'A Plan reviewer asks nothing: it reads the project and reports findings.';

export interface ReviewerHooksDeps {
  readonly state: StateStore;
  readonly log: Logger;
  readonly mcp: { readonly url: string };
  readonly runs: Pick<ReviewerRuns, 'begin' | 'startFailed' | 'turnEnded' | 'stateChanged'>;
  /** The plan's folder, made when it is not there yet: its pictures and dropped files. */
  planFilesDir(shapeId: ShapeId): string;
  /** The plan's launch, as its own session's: the project's account at the plan's model and effort. */
  launch(projectId: ProjectId, model: string | null, effort: Effort | null): ShapeLaunch;
  /** The read-only sandbox a Plan session runs commands in; absent, the reviewer runs none. */
  readonly prepare?: (input: ShapePrepareInput) => Promise<ShapePrepared>;
}

export function reviewerHooks(deps: ReviewerHooksDeps): ExploreOwnerHooks {
  const { state } = deps;

  const describe = (conv: ConversationRow) => {
    const { shapeId, slot } = parseReviewerOwnerId(conv.ownerId);
    const shape = getShape(state.db, shapeId);
    const launch = deps.launch(conv.projectId, shape.model, shape.effort);
    return {
      shapeId,
      slot,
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
    const { shapeId, slot, launch } = describe(conv);
    // A run the daemon no longer holds (it restarted mid-review) starts no session.
    deps.runs.begin(conv.id, start.sessionId);
    const project = getProject(state.db, conv.projectId);
    const planDir = deps.planFilesDir(shapeId);
    const ending = new AbortController();
    // Read-only: nothing asks for writes, so the sandbox is Plan's own.
    const prepared =
      deps.prepare === undefined
        ? null
        : await deps.prepare({
            projectId: conv.projectId,
            conversationId: conv.id,
            shapeId,
            sessionId: start.sessionId,
            harness: launch.account.harness,
            env: launch.env,
            resumeProviderSessionId: null,
            planFiles: planDir,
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
      const access: ShapeAccess = {
        ...launch.access,
        filesDir: planDir,
        planFilesDir: planDir,
        agentModels: [],
        judge: JudgeKind.Rules,
        ...(commands === undefined ? {} : { commands }),
      };
      const policy = buildTrustPolicy({
        surface: TrustSurface.Chat,
        projectName: project.name,
        checkout: launch.cwd,
        gateCommand: project.gateCommand,
        liveSystems: [],
        switches: trustSwitchesFor(state.db, project.id, warnInvalidTrust(deps.log)),
        grants: [],
        yourMcpServers: [],
        claudeConnectors: false,
        // The session only reads, so Docker is closed to it and no compose service is named.
        devAccess: {
          ...sessionDevAccess(project, {
            sandboxed: (prepared?.sandbox ?? null) !== null,
            writes: false,
          }),
          compose: null,
        },
        precedents: precedentLines(listPrecedents(state.db, project.id), false),
      });
      const tools = commands === undefined ? READ_TOOLS : [...READ_TOOLS, 'Bash'];
      return {
        spec: {
          sessionId: start.sessionId,
          conversationId: conv.id,
          policy,
          profile: {
            kind: 'explore',
            judge: JudgeKind.Rules,
            systemPrompt: reviewerSystemPrompt(slot),
            tools,
            allowedTools: SHAPE_REVIEWER_TOOLS,
            disallowedTools: [],
            agents: {},
          },
          cwd: launch.cwd,
          instructions: prepared?.instructions ?? null,
          prompt: [prepared?.note ?? null, start.first.text]
            .filter((part): part is string => part !== null && part !== '')
            .join('\n\n'),
          model: launch.model,
          effort: launch.effort,
          resumeProviderSessionId: null,
          env: launch.env,
          account: launch.account,
          // Codex's search runs at OpenAI with no hook call, and a reviewer reads only the project.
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
        // The run fails with the real reason, whichever step of the start threw.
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
