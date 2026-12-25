import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import {
  Answerer,
  BUILDER_INSTRUCTIONS,
  BuilderToolName,
  builderToolList,
  DomainError,
  refusalText,
} from '@10db/contracts';
import { z } from 'zod';
import { agentRefusal } from '../api';
import type { Logger } from '../log';
import { measureWork, WorkKind } from '../slow-work';
import { createBuilderTools, type BuilderServices } from './tools';

export interface BuilderMcpDeps {
  readonly services: BuilderServices;
  readonly log: Logger;
}

const ToolName = z.enum(BuilderToolName);

/**
 * The API routes each tool stands for, as registered: an agent gets a tool only while the table of
 * actions opens every one of them to it, so no tool is a way round the table. Starting a Shape has no route but the endpoint's own.
 */
const TOOL_ROUTES: Readonly<Record<BuilderToolName, readonly string[]>> = {
  [BuilderToolName.ListProjects]: ['GET /projects'],
  [BuilderToolName.ListKinds]: ['GET /kinds'],
  [BuilderToolName.ListTasks]: ['GET /projects/:projectId/tasks'],
  [BuilderToolName.ListGoals]: ['GET /projects/:projectId/goals'],
  [BuilderToolName.GetGoal]: ['GET /goals/:goalId'],
  [BuilderToolName.CreateTask]: ['POST /projects/:projectId/tasks'],
  [BuilderToolName.EditTask]: ['PATCH /tasks/:taskId'],
  [BuilderToolName.RemoveTask]: ['POST /tasks/:taskId/remove'],
  [BuilderToolName.StartTask]: ['POST /tasks/:taskId/start'],
  [BuilderToolName.MoveTask]: ['POST /tasks/:taskId/move'],
  [BuilderToolName.RunNext]: ['POST /tasks/:taskId/run-next'],
  [BuilderToolName.ListInbox]: ['GET /inbox'],
  [BuilderToolName.StartShape]: ['ALL /builder/mcp'],
  [BuilderToolName.ImportPlan]: ['POST /projects/:projectId/plans/import'],
  [BuilderToolName.SearchKnowledge]: ['GET /projects/:projectId/knowledge'],
  [BuilderToolName.SaveDecision]: ['POST /projects/:projectId/decisions'],
  [BuilderToolName.SavePrinciple]: ['POST /projects/:projectId/principles'],
  [BuilderToolName.SupersedeKnowledge]: [
    'POST /decisions/:id/supersede',
    'POST /principles/:id/supersede',
  ],
  [BuilderToolName.RetireKnowledge]: ['POST /principles/:id/retire'],
  [BuilderToolName.WithdrawKnowledge]: [
    'POST /decisions/:id/withdraw',
    'POST /principles/:id/withdraw',
  ],
  [BuilderToolName.ListProposals]: ['GET /projects/:projectId/proposals'],
};

/** Why an agent may not use a tool, in words; null when it may. */
function agentToolRefusal(tool: BuilderToolName): string | null {
  for (const route of TOOL_ROUTES[tool]) {
    const refusal = agentRefusal(route);
    if (refusal !== null) return refusal.message;
  }
  return null;
}

function errorText(error: unknown, deps: BuilderMcpDeps, tool: string): string {
  if (error instanceof DomainError) return error.message;
  // The words the desktop shows for the API's 400, so a refusal reads the same in both.
  if (error instanceof z.ZodError) return refusalText(error.issues);
  deps.log.error({ err: error, tool }, 'builder mcp tool failed');
  return `The ${tool} call failed inside 10db and was not completed. Try again; if it keeps failing, tell the builder.`;
}

/**
 * Stateless streamable-HTTP MCP endpoint for the agents the builder runs. The API checks the credential
 * before a call gets here, and says who it acts as. The tool handlers sit on the SDK's server so 10db parses the
 * input itself: no SDK validation text reaches the client.
 */
export function createBuilderMcpHandler(
  deps: BuilderMcpDeps,
): (req: Request, by: Answerer) => Promise<Response> {
  const tools = createBuilderTools(deps.services);
  return async (req, by) => {
    const mcp = new McpServer(
      { name: '10db-builder', version: '0.1.0' },
      { capabilities: { tools: {} }, instructions: BUILDER_INSTRUCTIONS },
    );
    mcp.server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: builderToolList() }));
    mcp.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const { name, arguments: args } = request.params;
      const tool = ToolName.safeParse(name);
      if (!tool.success)
        return {
          isError: true,
          content: [{ type: 'text' as const, text: `Unknown tool: ${name}` }],
        };
      const refused = by === Answerer.Agent ? agentToolRefusal(tool.data) : null;
      if (refused !== null)
        return { isError: true, content: [{ type: 'text' as const, text: refused }] };
      try {
        // Creating or editing a task checks the landing branch on origin, so a handler may be async.
        const output: unknown = await measureWork(WorkKind.Mcp, `mcp builder ${name}`, () =>
          tools[tool.data](args ?? {}, by),
        );
        return { content: [{ type: 'text' as const, text: JSON.stringify(output) }] };
      } catch (error) {
        return {
          isError: true,
          content: [{ type: 'text' as const, text: errorText(error, deps, name) }],
        };
      }
    });
    // No sessionIdGenerator means stateless mode; passing `undefined` explicitly fails exactOptionalPropertyTypes.
    const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
    await mcp.connect(transport);
    try {
      return await transport.handleRequest(req);
    } finally {
      void mcp.close();
    }
  };
}
