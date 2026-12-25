import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  callSkillTool,
  clientFromMcp,
  connectionFrom,
  httpExchange,
  isSkillTool,
  sentFrom,
  skillToolList,
  SkillVersionState,
  type SkillTool,
  type SkillToolContext,
} from '@10db/agent-skill';
import { AGENT_SKILL_TOKEN_FILE, BUILDER_INSTRUCTIONS, builderToolList } from '@10db/contracts';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  CallToolRequestSchema,
  CallToolResultSchema,
  ErrorCode,
  JSONRPCErrorResponseSchema,
  ListToolsRequestSchema,
  McpError,
  type CallToolResult,
} from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { outboundFetch } from '../outbound';
import { runningDaemon } from '../runtime-files';

const NOT_RUNNING = '10db is not running: open the 10db app and try again';

export interface BuilderBridgeOptions {
  readonly dataDir: string;
  /** How long one forwarded call may take. */
  readonly timeoutMs: number;
}

const Reply = z.union([
  z.object({ error: JSONRPCErrorResponseSchema.shape.error }),
  z.object({ result: CallToolResultSchema }),
]);

function failure(message: string): McpError {
  return new McpError(ErrorCode.InternalError, message);
}

/**
 * Whether `fetch` failed because nothing listens on the port (the daemon stopped since
 * daemon.json was written). Node's fetch reports every network failure as TypeError('fetch
 * failed'); only a refused connection means the call never reached 10db.
 */
function refusedConnection(error: unknown): boolean {
  if (!(error instanceof TypeError)) return false;
  const cause: unknown = error.cause;
  return (
    typeof cause === 'object' && cause !== null && 'code' in cause && cause.code === 'ECONNREFUSED'
  );
}

const MAY_HAVE_COMPLETED =
  'The connection to 10db failed, and the call may have completed: check with a list tool before trying again';

/** What only a client of this bridge is told: the daemon's endpoint has no command tools. */
const COMMAND_INSTRUCTIONS = [
  "10db's commands (tendb_read, tendb_run): they cover what the tools above don't, such as project settings, hazards, plan import, goals, Inbox answers, runs and batches.",
  '- Where the 10db-task skill says `node $T <command>`, call one of these tools with that command instead.',
  "- For anything else the app does, run actions with a word or two to find the action, action with its name to see its input, then do with that name and the object `input`. One marked only you is the builder's: tell them, and don't look for a way round it.",
  '- Use start, retry, eval-run, ship, abandon, remove, close and answer only when the builder asks.',
].join('\n');

/** The agents' own token: whoever runs this bridge is an agent to 10db, never the builder. */
const readAgentToken = (dataDir: string): string =>
  readFileSync(join(dataDir, AGENT_SKILL_TOKEN_FILE), 'utf8').trim();

/** The bridge is no installed skill, so it sends no skill version for the daemon to judge. */
const NO_SKILL: SkillToolContext['version'] = { version: null, state: SkillVersionState.Missing };

/**
 * One command tool, run here as `node tendb.mjs` runs it: with the skill's own token, so the daemon
 * holds it to an agent's routes and answers, never the builder's.
 */
async function runCommandTool(
  dataDir: string,
  tool: SkillTool,
  input: unknown,
  clientName: string | undefined,
): Promise<CallToolResult> {
  if (runningDaemon(dataDir, () => '') === null) throw failure(NOT_RUNNING);
  // The token is read at the first call of the API, so help needs none.
  const exchange: SkillToolContext['exchange'] = sentFrom(clientFromMcp(clientName), (call) =>
    httpExchange(
      connectionFrom(dataDir, (file) => readFileSync(file, 'utf8')),
      NO_SKILL.version,
      outboundFetch,
    )(call),
  );
  const { text, isError } = await callSkillTool(tool, input, { exchange, version: NO_SKILL });
  return { content: [{ type: 'text', text }], isError };
}

/**
 * The stdio side of the builder's MCP endpoint. A client starts it once per session, so it
 * answers initialize and the tool list itself, and works before 10db is open. Only a tool call
 * reaches the daemon. An endpoint tool, defined as the daemon serves it, is one stateless POST
 * that carries the agents' token, read from the data dir for that call alone; a failure of it is an
 * McpError, which the SDK sends back with the request's id. A command tool runs the skill's code.
 */
export function createBuilderBridge(options: BuilderBridgeOptions): McpServer {
  const mcp = new McpServer(
    { name: '10db-builder', version: '0.1.0' },
    {
      capabilities: { tools: {} },
      instructions: `${BUILDER_INSTRUCTIONS}\n\n${COMMAND_INSTRUCTIONS}`,
    },
  );
  mcp.server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: [...builderToolList(), ...skillToolList()],
  }));
  mcp.server.setRequestHandler(CallToolRequestSchema, async (request): Promise<CallToolResult> => {
    const { name, arguments: input } = request.params;
    if (isSkillTool(name))
      return runCommandTool(options.dataDir, name, input, mcp.server.getClientVersion()?.name);
    const daemon = runningDaemon(options.dataDir, readAgentToken);
    if (daemon === null) throw failure(NOT_RUNNING);
    let response: Response;
    try {
      response = await outboundFetch(`http://127.0.0.1:${String(daemon.info.port)}/builder/mcp`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${daemon.token}`,
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: request.params,
        }),
        signal: AbortSignal.timeout(options.timeoutMs),
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'TimeoutError') {
        throw failure(`10db did not answer within ${String(options.timeoutMs / 1000)} seconds`);
      }
      throw failure(refusedConnection(error) ? NOT_RUNNING : MAY_HAVE_COMPLETED);
    }
    if (response.status === 401) {
      throw failure('10db refused the token. It may be restarting: try again in a moment');
    }
    const reply = await response.json().then(
      (body: unknown) => {
        const parsed = Reply.safeParse(body);
        return parsed.success ? parsed.data : null;
      },
      () => null,
    );
    if (reply !== null && 'error' in reply) {
      throw new McpError(reply.error.code, reply.error.message, reply.error.data);
    }
    if (!response.ok) throw failure(`10db answered HTTP ${String(response.status)}`);
    if (reply === null) throw failure("10db's answer could not be read");
    return reply.result;
  });
  return mcp;
}
