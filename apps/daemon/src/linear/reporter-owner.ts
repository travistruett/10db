import {
  ConflictError,
  ConversationItemKind,
  DeniedBy,
  LinearVia,
  parseItemBody,
  ReporterToolName,
  TaskId,
  TrustSurface,
  type AccountId,
  type Effort,
  type Provider,
  type ProjectId,
  type SessionId,
} from '@10db/contracts';
import { getProject, listPrecedents, type ConversationRow } from '@10db/db';
import { pictureLimitsFor, type ExploreOwnerHooks, type ExploreStart } from '../conversation';
import { usesClaudeAiConnectors, type AccountExpectation } from '../environment';
import type { StateStore } from '../events';
import type { Logger } from '../log';
import { trustSwitchesFor, warnInvalidTrust } from '../permissions';
import type { LaneSandboxSpec } from '../sandbox';
import type { YourSessionServer } from '../sessions';
import { buildTrustPolicy, precedentLines, sessionDevAccess } from '../trust';
import { readReporterFacts, reporterBrief } from './reporter-brief';
import { linearToolPrefixes, runToolNames } from './reporter-guard';
import type { LinearSignInReads } from './reporter-reach';
import { connectorOffNote } from './sign-in-needed';
import {
  authorizedLinearServer,
  createLinearCommentWriter,
  LinearWriteError,
  type LinearCommentWriter,
} from './reporter-writer';
import { LinearKeyUnusableError } from './read-service';
import { snapshotBrief } from './snapshot';
import type { LinearReporter, LinearReporterRuns } from './reporter';

// The Linear reporter as an owner of the explore engine. Its session is the
// smallest one 10db opens: no built-in tool but ToolSearch, no repository server, no plugin, no agent and no
// web, with Linear's tools and 10db's report tool, every call answered by the reporter's own rule.

/** The share of the context window past which a session would continue fresh; a run never gets near it. */
const FRESH_AT_CONTEXT_PCT = 70;

/** The reporter's tool of 10db's: it hands over words and what Linear shows, and 10db does the rest. */
const REPORTER_TOOLS: readonly string[] = [`mcp__10db__${ReporterToolName.ReportLinearPost}`];

const SYSTEM_PROMPT = [
  "You are 10db's Linear reporter. You keep one Linear issue up to date from the facts you are given.",
  "You have Linear's read tools and one of 10db's: report_linear_post. Nothing else works.",
  "You write the words of each comment and nothing more: hand its body to report_linear_post, with the issue's statuses when the update moves its status. 10db writes the comment and picks the status. When 10db's answer lists next calls, make each of them in order with exactly its arguments.",
  'When your first message asks you to read the issue instead, you only read, and your reply is the answer.',
].join('\n');

const NOTHING_TO_ASK = 'The reporter runs no tool but Linear and 10db’s report tools.';

/** What a run's launch needs of the project's account: its Efficient tier model, and how to open it. */
export interface ReporterLaunch {
  readonly cwd: string;
  /** What the account launches the model with. */
  readonly model: string;
  readonly modelId: string;
  readonly effort: Effort;
  readonly env: Readonly<Record<string, string>>;
  readonly account: AccountExpectation;
}

/** What preparing a run's session made: the sandbox and Linear's servers, and how to take them down. */
export interface ReporterPrepared {
  readonly sandbox: LaneSandboxSpec | null;
  /** Only the account's `mcp.linear.app` entries, or the one entry that carries the project's key. */
  readonly yourMcpServers: Readonly<Record<string, YourSessionServer>>;
  /** Whether the key the entry carries is still the project's saved key and in use; null when it carries none. */
  readonly keyCurrent: (() => boolean) | null;
  /** The claude.ai connectors off for the project, as every session's. */
  readonly claudeConnectorsOff: readonly string[];
  readonly credentialsExpireAt: string | null;
  track(pid: number): void;
  release(): Promise<void>;
}

export interface ReporterHooksDeps {
  readonly state: StateStore;
  readonly log: Logger;
  readonly mcp: { readonly url: string };
  readonly runs: LinearReporterRuns & Pick<LinearReporter, 'verdict' | 'toolResult'>;
  readonly signIns: LinearSignInReads;
  /** How 10db writes a comment through a Linear server it can sign in to; the production way when absent. */
  readonly commentWriter?: (server: {
    readonly url: string;
    readonly headers: Readonly<Record<string, string>>;
  }) => LinearCommentWriter;
  /**
   * The Efficient-tier launch of the account the run goes out on: the project's own, or the one standing in
   * for it while the project's own is not signed in to Linear.
   */
  launch(projectId: ProjectId, accountId: AccountId): ReporterLaunch;
  prepare(input: {
    readonly projectId: ProjectId;
    readonly sessionId: SessionId;
    readonly harness: Provider;
    readonly env: Readonly<Record<string, string>>;
  }): Promise<ReporterPrepared>;
}

/**
 * A writer that sends nothing once the project's key was replaced or disconnected, or its updates switched off:
 * the refusal is certain, so the row is retried and never written twice.
 */
function whileKeyCurrent(writer: LinearCommentWriter, current: () => boolean): LinearCommentWriter {
  const check = (): void => {
    if (!current())
      throw new LinearWriteError(
        "The project's Linear key was replaced or disconnected, or its updates were switched off.",
        true,
      );
  };
  return {
    postComment(input) {
      check();
      return writer.postComment(input);
    },
    preparePicture(input) {
      check();
      return writer.preparePicture(input);
    },
  };
}

export function reporterHooks(deps: ReporterHooksDeps): ExploreOwnerHooks {
  const { state } = deps;
  const describe = (conv: ConversationRow) => {
    const launch = deps.launch(
      conv.projectId,
      deps.runs.accountOf(conv.id) ?? getProject(state.db, conv.projectId).accountId,
    );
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
    const project = getProject(state.db, conv.projectId);
    const { launch } = describe(conv);
    const harness = launch.account.harness;
    const prepared = await deps.prepare({
      projectId: conv.projectId,
      sessionId: start.sessionId,
      harness,
      env: launch.env,
    });
    try {
      // The claude.ai connector is loaded only on a plan whose Linear is one, or whose connector list is unread.
      const row = (await deps.signIns.list(conv.projectId)).rows.find(
        (r) => r.accountId === launch.account.accountId,
      );
      // The key was replaced, disconnected or switched off while the session was being made: it is never used.
      if (prepared.keyCurrent !== null && !prepared.keyCurrent())
        throw new ConflictError(
          "The project's Linear key changed while the session started. 10db will try again.",
        );
      // Switched off since the pickup: a run with no Linear would read as signed out.
      if (row?.connectorOff === true && Object.keys(prepared.yourMcpServers).length === 0)
        throw new ConflictError(connectorOffNote(row.accountLabel));
      const connector =
        usesClaudeAiConnectors(harness, launch.account.kind) &&
        row !== undefined &&
        (row.via === LinearVia.Connector || (row.via === LinearVia.None && row.unchecked));
      const { posts, run } = deps.runs.begin({
        conversationId: conv.id,
        sessionId: start.sessionId,
        accountId: launch.account.accountId,
        linearPrefixes: linearToolPrefixes({
          connector,
          entries: Object.keys(prepared.yourMcpServers),
          harness,
        }),
        // 10db writes the comments itself when one of the account's Linear entries carries a sign-in it can use.
        writer: ((): LinearCommentWriter | null => {
          const server = authorizedLinearServer(prepared.yourMcpServers);
          if (server === null) return null;
          const writer = (deps.commentWriter ?? createLinearCommentWriter)(server);
          const { keyCurrent } = prepared;
          return keyCurrent === null ? writer : whileKeyCurrent(writer, keyCurrent);
        })(),
        keyCurrent: prepared.keyCurrent,
      });
      const policy = buildTrustPolicy({
        surface: TrustSurface.Chat,
        projectName: project.name,
        checkout: launch.cwd,
        gateCommand: project.gateCommand,
        liveSystems: [],
        switches: trustSwitchesFor(state.db, project.id, warnInvalidTrust(deps.log)),
        grants: [],
        yourMcpServers: Object.keys(prepared.yourMcpServers),
        claudeConnectors: connector,
        // The session only reads, so Docker is closed to it and no compose service is named.
        devAccess: {
          ...sessionDevAccess(project, { sandboxed: prepared.sandbox !== null, writes: false }),
          compose: null,
        },
        precedents: precedentLines(listPrecedents(state.db, project.id), false),
      });
      const prompt = [
        run.match !== null
          ? run.match.brief
          : run.readOnly && run.link !== null
            ? snapshotBrief(run.link)
            : reporterBrief(
                readReporterFacts(state.db, TaskId.parse(conv.ownerId), posts, run.direct),
              ),
        // A session may list its MCP tools deferred, behind a search: naming them in full lets it find them.
        `Your tools, by full name: ${runToolNames(run).join(', ')}. If one isn't in your list, search for it by that name first (ToolSearch, tool_search).`,
        start.first.text,
      ].join('\n\n');
      return {
        spec: {
          sessionId: start.sessionId,
          conversationId: conv.id,
          policy,
          profile: {
            kind: 'explore',
            systemPrompt: SYSTEM_PROMPT,
            tools: ['ToolSearch'],
            allowedTools: REPORTER_TOOLS,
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
          // Codex's search runs at OpenAI with no hook call, so it is off whatever the Web switch says.
          webSearch: 'disabled',
          mcp: { url: deps.mcp.url, token: start.mcpToken, toolTimeoutMs: 60_000 },
          hookWaitMs: 60_000,
          sandbox: prepared.sandbox,
          projectMcpServers: {},
          yourMcpServers: prepared.yourMcpServers,
          claudeConnectors: connector,
          claudeConnectorsOff: prepared.claudeConnectorsOff,
          // The builder bound Linear to this project; a repo turning connectors off is about its work sessions.
          claudeConnectorsDespiteRepo: true,
          canUseTool: () =>
            Promise.resolve({ behavior: 'deny', message: NOTHING_TO_ASK, by: DeniedBy.TenDb }),
          preToolUse: (req) => deps.runs.verdict(start.sessionId, req),
          // The result of the upload request 10db named is where it sends a picture; a failed call has none.
          postToolUse: (req) => {
            deps.runs.toolResult(start.sessionId, req);
          },
          toolFailed: (req) => {
            deps.runs.toolResult(start.sessionId, { ...req, response: null });
          },
        },
        limits: pictureLimitsFor(launch.account.kind, {
          accountId: launch.account.accountId,
          launchId: launch.model,
        }),
        expiresAt: prepared.credentialsExpireAt,
        accountId: launch.account.accountId,
        model: launch.modelId,
        release: () => prepared.release(),
        track: (pid) => {
          prepared.track(pid);
        },
      };
    } catch (error) {
      await prepared.release();
      throw error;
    }
  };

  return {
    freshAtContextPct: FRESH_AT_CONTEXT_PCT,

    async spec(conv, start) {
      try {
        return await build(conv, start);
      } catch (error) {
        // The run's rows fail with the real reason, whichever step of the start threw.
        deps.runs.startFailed(
          conv.id,
          error instanceof Error ? error.message : String(error),
          ...(error instanceof LinearKeyUnusableError ? ([true] as const) : []),
        );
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

    // A run on a stand-in is that account's session: its usage, its limit, and its Linear answers.
    account: (conv) => deps.runs.accountOf(conv.id),

    // A run is told what is owed in its first message, so there is nothing to carry over.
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
