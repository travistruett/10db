import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import {
  ChatId,
  ChatToolInputs,
  ChatToolName,
  SecondOpinionToolInputs,
  SecondOpinionToolName,
  CheckDesignInput,
  CannotSetUpCopyInput,
  ConversationOwnerKind,
  DomainError,
  McpToolInputs,
  McpToolName,
  REPORTER_TOOL_DESCRIPTIONS,
  RADAR_TOOL_DESCRIPTIONS,
  RadarToolInputs,
  RadarToolName,
  ReporterToolInputs,
  ReporterToolName,
  SaveCopySetupInput,
  SaveDevLoginInput,
  ShapeToolInputs,
  ShapeToolName,
  TopicDraftToolName,
  type ConversationId,
  type ProjectId,
  type SessionId,
  type WorkstreamId,
} from '@10db/contracts';
import {
  copySetupPassOf,
  getConversation,
  getLiveSessionByTokenHash,
  getWorkstreamRow,
  isLaneSession,
  isTopicDraftChat,
  onboardingProjectOf,
  type SessionRow,
} from '@10db/db';
import { z } from 'zod';
import { cannotSetUpCopyTool, saveCopySetupTool } from '../copy-setup';
import { GitNetworkError, GitTrustError } from '../git';
import { ParkedError } from '../inbox';
import { hashToken } from './tokens';
import { measureWork, WorkKind } from '../slow-work';
import { ClaimWaits } from './claim-wait';
import { CHAT_TOOL_DESCRIPTIONS } from './chat-tools';

const SECOND_OPINION_TOOL_DESCRIPTION =
  'Finish the second opinion and end the run: a verdict of one line, your findings (severity, text, and the plan row key when the finding is about a row, else null) and your full reply in Markdown, with a blank line between paragraphs. Call it once, last.';
import { SHAPE_TOOL_DESCRIPTIONS } from './shape-tools';
import { browserTools } from './browser-tools';
import { checkDesignTool, offersDesignCheck } from './design-check-tool';
import { offersSignInSetup, saveDevLoginTool } from './sign-in-setup-tool';
import { requestReadTool } from './read-request-tool';
import { ToolImages } from './tool-images';
import { createToolHandlers, TOOL_DESCRIPTIONS, type McpDeps } from './tools';

function errorText(error: unknown, deps: McpDeps, tool: string, args: unknown): string {
  // The card stays open; its answer reaches the next session's prompt, so a retry would open a second card.
  if (error instanceof ParkedError)
    return '10db parked this session until the builder answers. Do not ask again: the answer arrives in the prompt of the session that resumes this work. End your turn now.';
  if (error instanceof DomainError) return error.message;
  // The builder already has a card about it, and only the builder can put the checkout right.
  if (error instanceof GitTrustError)
    return `${error.message}. The builder has a card about it. Don't work around it: end your turn now.`;
  // What git said (its message has every URL's credentials masked) tells the agent why a push or fetch failed.
  if (error instanceof GitNetworkError) {
    deps.log.warn({ err: error, tool }, 'mcp git network call failed');
    return `The ${tool} call failed: ${error.message}`;
  }
  if (error instanceof z.ZodError)
    return `Invalid input: ${error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`;
  const opId = z.object({ opId: z.string() }).safeParse(args);
  deps.log.error(
    { err: error, tool, opId: opId.success ? opId.data.opId : null },
    'mcp tool failed',
  );
  return `The ${tool} call failed inside 10db and was not completed. Check that your input is valid for the current repository state; if it keeps failing, report the problem to the builder with ask_human.`;
}

/** A tool as the endpoint registers it: its name, words, input schema and what running it does. */
interface RegisteredTool {
  readonly name: string;
  readonly description: string;
  readonly schema: z.ZodType;
  /** False to leave the tool's schema behind Claude Code's tool search; unset loads it, as the server does. */
  readonly alwaysLoad?: boolean;
  run(input: unknown): Promise<unknown>;
}

/** The tool `_meta` key Claude Code reads to load a tool up front or defer it behind tool search. */
export const ALWAYS_LOAD_META = 'anthropic/alwaysLoad';

/**
 * The lane tools whose schemas load at the start. Every lane calls them, and write_handoff must be at hand
 * when the context hook asks for it; the rest are named in the start and loaded by tool search when used.
 */
export const ALWAYS_LOADED_LANE_TOOLS: ReadonlySet<string> = new Set([
  McpToolName.GetContext,
  McpToolName.CompleteStep,
  McpToolName.WriteHandoff,
  McpToolName.Commit,
  McpToolName.AskHuman,
  McpToolName.RecordEvidence,
]);

function laneTools(
  deps: McpDeps,
  sessionId: SessionId,
  workstreamId: WorkstreamId,
  claimWaits: ClaimWaits,
): RegisteredTool[] {
  const handlers = createToolHandlers(deps, sessionId, workstreamId, claimWaits);
  // An onboarding repair stays at the commit it began on: it is never offered the tool that merges the base in.
  const repairs =
    onboardingProjectOf(deps.state.db, getWorkstreamRow(deps.state.db, workstreamId).taskId) !==
    null;
  const offered = Object.values(McpToolName).filter(
    (name) => !(repairs && name === McpToolName.MergeBase),
  );
  const tools: RegisteredTool[] = offered.map((name) => ({
    name,
    description: TOOL_DESCRIPTIONS[name],
    schema: McpToolInputs[name],
    // Each handler takes its own tool's parsed input; the registry pairs them by name.
    run: (input) => (handlers[name] as (input: unknown) => Promise<unknown>)(input),
  }));
  // A task with an approved mock-up is also offered the tool that shows it beside the app.
  if (deps.pictures !== undefined && offersDesignCheck(deps.state.db, workstreamId)) {
    const check = checkDesignTool(
      {
        state: deps.state,
        pictures: deps.pictures,
        sessionId,
        serveWorktree: deps.serveWorktree,
        signal: deps.sessionSignal(sessionId),
      },
      workstreamId,
    );
    tools.push({
      name: check.name,
      description: check.description,
      schema: check.schema,
      run: (input) => check.run(CheckDesignInput.parse(input)),
    });
  }
  // The task setting up its project's picture sign-in is offered the tool that saves a dev login.
  if (deps.signInSetup !== undefined && offersSignInSetup(deps.state.db, workstreamId)) {
    const save = saveDevLoginTool(
      { db: deps.state.db, signInSetup: deps.signInSetup },
      workstreamId,
    );
    tools.push({
      name: save.name,
      description: save.description,
      schema: save.schema,
      run: (input) => save.run(SaveDevLoginInput.parse(input)),
    });
  }
  // A pass copy's setup task is offered the two tools that end its session.
  if (deps.copySetup !== undefined) {
    const taskId = getWorkstreamRow(deps.state.db, workstreamId).taskId;
    if (copySetupPassOf(deps.state.db, taskId) !== null) {
      const save = saveCopySetupTool(deps.copySetup, taskId);
      const cannot = cannotSetUpCopyTool(deps.copySetup, taskId);
      tools.push(
        {
          name: save.name,
          description: save.description,
          schema: SaveCopySetupInput,
          run: (input) => Promise.resolve(save.run(SaveCopySetupInput.parse(input))),
        },
        {
          name: cannot.name,
          description: cannot.description,
          schema: CannotSetUpCopyInput,
          run: (input) => Promise.resolve(cannot.run(CannotSetUpCopyInput.parse(input))),
        },
      );
    }
  }
  // An onboarding repair's lane is offered the two tools that prove its fix or end it.
  for (const tool of deps.onboardingTools?.(workstreamId) ?? [])
    tools.push({
      name: tool.name,
      description: tool.description,
      schema: tool.schema,
      run: (input) => tool.run(input),
    });
  // A lane with a sandbox can ask the builder to read a folder outside its copy, in a read-only step too.
  const readRequest = deps.readRequestFor?.(sessionId);
  if (readRequest !== undefined) tools.push(requestReadTool(readRequest));
  // A lane with a sandbox is offered its own browser, held to the servers the lane started.
  if (deps.laneBrowser !== undefined && deps.dataDir !== undefined) {
    for (const tool of browserTools({
      state: deps.state,
      dataDir: deps.dataDir,
      laneBrowser: deps.laneBrowser,
      pictures: deps.pictures,
      sessionId,
      signal: deps.sessionSignal(sessionId),
    }))
      tools.push(tool);
  }
  return tools.map((tool) => ({ ...tool, alwaysLoad: ALWAYS_LOADED_LANE_TOOLS.has(tool.name) }));
}

/** The chat a conversation's session belongs to. */
interface ChatSession {
  readonly chatId: ChatId;
  readonly conversationId: ConversationId;
  readonly projectId: ProjectId;
}

/** Plan's tools, offered to every chat's session: a chat with no plan yet makes one by `propose_plan`. */
function shapeTools(
  deps: McpDeps,
  sessionId: SessionId,
  chat: ChatSession,
): RegisteredTool[] | null {
  if (!deps.shapeTools) return null;
  const handlers = deps.shapeTools({ sessionId, ...chat });
  const tools = Object.values(ShapeToolName).flatMap((name) => {
    const handler = handlers[name] as ((input: unknown) => Promise<unknown>) | undefined;
    return handler
      ? [
          {
            name,
            description: SHAPE_TOOL_DESCRIPTIONS[name],
            schema: ShapeToolInputs[name],
            run: handler,
          },
        ]
      : [];
  });
  return tools.length > 0 ? tools : null;
}

/** The tools of a chat's session, or null when 10db was given none to offer. */
function chatTools(deps: McpDeps, session: SessionRow, chat: ChatSession): RegisteredTool[] | null {
  if (!deps.chatTools) return null;
  const handlers = deps.chatTools({ sessionId: session.id, ...chat });
  // New Topic's draft tools are offered to the one chat that fills a draft, and to no other.
  const draftChat = isTopicDraftChat(deps.state.db, chat.chatId);
  const draftTools: readonly string[] = Object.values(TopicDraftToolName);
  return Object.values(ChatToolName)
    .filter((name) => draftChat || !draftTools.includes(name))
    .map((name) => ({
      name,
      description: CHAT_TOOL_DESCRIPTIONS[name],
      schema: ChatToolInputs[name],
      run: handlers[name],
    }));
}

/** The Linear reporter's tools, held to the session whose conversation is its own. */
function reporterTools(deps: McpDeps, session: SessionRow): RegisteredTool[] | null {
  const { reporter } = deps;
  if (reporter === undefined) return null;
  const sessionId = session.id;
  return [
    {
      name: ReporterToolName.ReportLinearPost,
      description: REPORTER_TOOL_DESCRIPTIONS[ReporterToolName.ReportLinearPost],
      schema: ReporterToolInputs[ReporterToolName.ReportLinearPost],
      run: (input) =>
        Promise.resolve(
          reporter.reportPost(
            sessionId,
            ReporterToolInputs[ReporterToolName.ReportLinearPost].parse(input),
          ),
        ),
    },
    {
      name: ReporterToolName.UploadLinearPicture,
      description: REPORTER_TOOL_DESCRIPTIONS[ReporterToolName.UploadLinearPicture],
      schema: ReporterToolInputs[ReporterToolName.UploadLinearPicture],
      run: (input) =>
        reporter.uploadPicture(
          sessionId,
          ReporterToolInputs[ReporterToolName.UploadLinearPicture].parse(input),
        ),
    },
  ];
}

/** A Radar run's one tool, `file_report`, for the run whose conversation the session is. */
function radarTools(deps: McpDeps, session: SessionRow): RegisteredTool[] | null {
  const { radar } = deps;
  const { conversationId } = session;
  if (radar === undefined || conversationId === null) return null;
  const schema = RadarToolInputs[RadarToolName.FileReport];
  return [
    {
      name: RadarToolName.FileReport,
      description: RADAR_TOOL_DESCRIPTIONS[RadarToolName.FileReport],
      schema,
      run: (input) => Promise.resolve(radar.fileReport(conversationId, schema.parse(input))),
    },
  ];
}

/** A second opinion's one tool, `finish_second_opinion`, for the run whose session this is. */
function secondOpinionTools(deps: McpDeps, session: SessionRow): RegisteredTool[] | null {
  const { secondOpinion } = deps;
  if (secondOpinion === undefined) return null;
  const sessionId = session.id;
  const schema = SecondOpinionToolInputs[SecondOpinionToolName.Finish];
  return [
    {
      name: SecondOpinionToolName.Finish,
      description: SECOND_OPINION_TOOL_DESCRIPTION,
      schema,
      run: (input) => {
        secondOpinion.finish(sessionId, schema.parse(input));
        return Promise.resolve({ done: true });
      },
    },
  ];
}

/**
 * A Plan reviewer session's one tool: `report_finding`, stamped with its run's lens and held to its run's
 * efforts by the runs, whatever the call names.
 */
function reviewerTools(deps: McpDeps, session: SessionRow): RegisteredTool[] | null {
  const { reviewer } = deps;
  if (reviewer === undefined) return null;
  const sessionId = session.id;
  const schema = ShapeToolInputs[ShapeToolName.ReportFinding];
  return [
    {
      name: ShapeToolName.ReportFinding,
      description: SHAPE_TOOL_DESCRIPTIONS[ShapeToolName.ReportFinding],
      schema,
      run: (input) => Promise.resolve(reviewer.report(sessionId, schema.parse(input))),
    },
  ];
}

/** A chat's session's tools: the chat's, and Plan's beside them whether or not the chat has a plan yet. */
function conversationTools(deps: McpDeps, session: SessionRow): RegisteredTool[] | null {
  if (session.conversationId === null) return null;
  const conv = getConversation(deps.state.db, session.conversationId);
  if (conv.ownerKind === ConversationOwnerKind.Reporter) return reporterTools(deps, session);
  if (conv.ownerKind === ConversationOwnerKind.Reviewer) return reviewerTools(deps, session);
  if (conv.ownerKind === ConversationOwnerKind.Radar) return radarTools(deps, session);
  if (conv.ownerKind === ConversationOwnerKind.SecondOpinion)
    return secondOpinionTools(deps, session);
  if (conv.ownerKind !== ConversationOwnerKind.Chat) return null;
  const chat: ChatSession = {
    // The owner id of a chat's conversation is a ChatId; parsed, as text read from the database.
    chatId: ChatId.parse(conv.ownerId),
    conversationId: conv.id,
    projectId: conv.projectId,
  };
  const own = chatTools(deps, session, chat);
  if (own === null) return null;
  const readRequest = deps.readRequestFor?.(session.id);
  return [
    ...own,
    ...(shapeTools(deps, session.id, chat) ?? []),
    ...(readRequest === undefined ? [] : [requestReadTool(readRequest)]),
  ];
}

/** Stateless streamable-HTTP MCP endpoint; the bearer token identifies the calling session. */
export function createMcpHandler(deps: McpDeps): (req: Request) => Promise<Response> {
  // Every session's claim waits in one place, so a deadlock check sees the waits of all of them.
  const claimWaits = deps.claimWaits ?? new ClaimWaits();
  return async (req) => {
    const token = /^Bearer (.+)$/.exec(req.headers.get('authorization') ?? '')?.[1];
    const session = token ? getLiveSessionByTokenHash(deps.state.db, hashToken(token)) : undefined;
    if (!session) return Response.json({ error: 'unauthorized' }, { status: 401 });

    // A session's tool set comes from its row: a lane's tools for a workstream. Any other session is a
    // chat's: the chat's tools held to its project, and Plan's tools beside them, plan or not (a chat with
    // none is refused the tools that need rows). A chat's session holds no lane, claim or area, so it never
    // gets a lane's tool.
    const tools = isLaneSession(session)
      ? laneTools(deps, session.id, session.workstreamId, claimWaits)
      : conversationTools(deps, session);
    if (tools === null) return Response.json({ error: 'unauthorized' }, { status: 401 });

    const server = new McpServer({ name: '10db', version: '0.1.0' });
    // What a carried story rehearsal came to is told to its lane in its next tool answer.
    const laneId = isLaneSession(session) ? session.workstreamId : null;
    const storyNotes = (): { type: 'text'; text: string }[] => {
      const lines = laneId === null ? [] : (deps.pictures?.takeStoryNotes(laneId) ?? []);
      return lines.length === 0
        ? []
        : [{ type: 'text' as const, text: `10db: ${lines.join(' ')}` }];
    };
    for (const tool of tools) {
      server.registerTool(
        tool.name,
        {
          description: tool.description,
          inputSchema: tool.schema,
          ...(tool.alwaysLoad === false ? { _meta: { [ALWAYS_LOAD_META]: false } } : {}),
        },
        async (args: unknown) => {
          try {
            const output = await measureWork(WorkKind.Mcp, `mcp ${tool.name}`, () =>
              tool.run(tool.schema.parse(args)),
            );
            // A tool whose result is pictures answers image blocks, which the session sees as its result.
            if (output instanceof ToolImages) {
              // Before the answer, so a session that gets the pictures as a message has them by its next request.
              deps.showImages?.(session.id, output);
              return {
                content: [
                  { type: 'text' as const, text: output.text },
                  ...output.images.map((image) => ({
                    type: 'image' as const,
                    data: image.data,
                    mimeType: image.mediaType,
                  })),
                  ...storyNotes(),
                ],
              };
            }
            return {
              content: [{ type: 'text' as const, text: JSON.stringify(output) }, ...storyNotes()],
            };
          } catch (error) {
            return {
              isError: true,
              content: [
                { type: 'text' as const, text: errorText(error, deps, tool.name, args) },
                ...storyNotes(),
              ],
            };
          }
        },
      );
    }
    // No sessionIdGenerator means stateless mode; passing `undefined` explicitly fails exactOptionalPropertyTypes.
    const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
    await server.connect(transport);
    try {
      return await transport.handleRequest(req);
    } finally {
      void server.close();
    }
  };
}
