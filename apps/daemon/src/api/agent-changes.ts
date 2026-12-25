import { AGENT_CLIENT_HEADER, AgentClient, ProjectId } from '@10db/contracts';
import type { Context, Next } from 'hono';
import { matchedRoutes } from 'hono/route';
import { z } from 'zod';
import { agentChangeOf } from './actions';
import type { ApiEnv } from './request-context';
import type { ApiServices } from './services';

/** The tool a caller says it runs in; one 10db doesn't know is another, and silence is null. */
function clientOf(header: string | undefined): AgentClient | null {
  if (header === undefined) return null;
  const known = z.enum(AgentClient).safeParse(header);
  return known.success ? known.data : AgentClient.Other;
}

/** The JSON read, or null where there is none: a body the route read is kept, so this reads it again. */
async function jsonOr(read: () => Promise<unknown>): Promise<unknown> {
  try {
    return await read();
  } catch {
    return null;
  }
}

/** The one change that is told with its old values, and Undo. */
const CHANGES_SETTINGS = 'PATCH /projects/:projectId';

const Tried = z.object({ dryRun: z.literal(true) });

/** Runs an agent's call. One that changed something is told in Activity: not a read, a refusal or a dry run. */
export async function runAgentCall(
  c: Context<ApiEnv>,
  next: Next,
  tell: ApiServices['tellAgentChange'],
): Promise<void> {
  const change = agentChangeOf(matchedRoutes(c), c.req.path);
  if (change === null) return next();
  const { route, action, params } = change;
  const project = ProjectId.safeParse(params['projectId']);
  const done = tell({
    action: action.name,
    says: action.says,
    params,
    settingsOf: route === CHANGES_SETTINGS && project.success ? project.data : null,
    client: clientOf(c.req.header(AGENT_CLIENT_HEADER)),
  });
  await next();
  if (!c.res.ok) return;
  const body = action.body?.kind === 'json' ? await jsonOr(() => c.req.json()) : null;
  if (Tried.safeParse(body).success) return;
  const isJson = c.res.headers.get('content-type')?.includes('json') === true;
  done({ body, answer: isJson ? await jsonOr(() => c.res.clone().json()) : null });
}
