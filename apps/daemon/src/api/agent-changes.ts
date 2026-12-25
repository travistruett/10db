import { AGENT_CLIENT_HEADER, AgentClient } from '@10db/contracts';
import type { Context, Next } from 'hono';
import { matchedRoutes } from 'hono/route';
import { z } from 'zod';
import { agentChangeOf } from './actions';
import type { ApiEnv } from './request-context';
import type { ApiServices } from './services';

/** The tool a caller says it runs in; one 10db doesn't know is another, and silence is null. */
export function agentClientOf(c: Context<ApiEnv>): AgentClient | null {
  const header = c.req.header(AGENT_CLIENT_HEADER);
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

/** What the answer to a dry run says of itself. */
const WroteNothing = z.object({ dryRun: z.literal(true) });

/** Runs an agent's call. One that changed something is told in Activity: not a read, a refusal or a dry run. */
export async function runAgentCall(
  c: Context<ApiEnv>,
  next: Next,
  tell: ApiServices['tellAgentChange'],
): Promise<void> {
  const change = agentChangeOf(matchedRoutes(c), c.req.path);
  if (change === null) return next();
  const { action, did, params } = change;
  const done = tell({ action: action.name, did, params, client: agentClientOf(c) });
  await next();
  if (!c.res.ok) return;
  const isJson = c.res.headers.get('content-type')?.includes('json') === true;
  const answer = isJson ? await jsonOr(() => c.res.clone().json()) : null;
  // Never by the request: a route that takes no dry run drops the word and makes the change.
  if (action.dryRun === true && WroteNothing.safeParse(answer).success) return;
  const body = action.body?.kind === 'json' ? await jsonOr(() => c.req.json()) : null;
  done({ body, answer });
}
