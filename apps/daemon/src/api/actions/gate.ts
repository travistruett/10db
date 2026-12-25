import { type Action, Because, Who } from './action';
import { ACTIONS } from './table';

/**
 * The endpoints that are not actions, by whether an agent's token may call one. Each holds its own calls: a
 * builder tool to the actions it stands for, a session's tool to that session's own token.
 */
const ENDPOINTS: Readonly<Record<string, boolean>> = {
  'ALL /builder/mcp': true,
  'ALL /mcp': false,
};

/** The partly open actions whose own route refuses what stays the builder's. */
const HELD_BY_THE_ROUTE: ReadonlySet<string> = new Set([
  'POST /projects',
  'PATCH /projects/:projectId',
  'POST /activity/:seq/undo',
  'PUT /playbook',
  'PUT /projects/:projectId/playbook',
  'PATCH /judge',
  'PATCH /accounts/:accountId',
  'PUT /settings/radar',
  'POST /projects/:projectId/tasks',
  'PATCH /tasks/:taskId',
  'POST /tasks/:taskId/remove',
  'GET /projects/:projectId/evals/:suiteKey/live/billing',
  'POST /projects/:projectId/evals/:suiteKey/live/runs',
]);

interface MatchedRoute {
  readonly method: string;
  readonly path: string;
}

/** The error a refused call gets, with a message an agent can pass on to the builder. */
export interface Refusal {
  readonly error: 'forbidden';
  readonly message: string;
}

const refuse = (message: string): Refusal => ({ error: 'forbidden', message });

const NOT_AN_ACTION = refuse("Only the 10db window can do this: it isn't an action");

/** What a caller that is not the builder is told when an action is the builder's, or this part of it is. */
export const onlyYours = (because: string): Refusal =>
  refuse(`Only you can do this, in the 10db app: ${because}`);

/** Whether a matched route is the global middleware every request passes through (`base.use('*')`). */
export function isGlobalMiddleware(route: MatchedRoute): boolean {
  return route.method === 'ALL' && route.path === '/*';
}

function actionOf(route: string): Action | undefined {
  const table: Readonly<Record<string, Action>> = ACTIONS;
  return Object.hasOwn(table, route) ? table[route] : undefined;
}

/** Why an agent may not call a route, named `<METHOD> <path as registered>`; null when it may. */
export function agentRefusal(route: string): Refusal | null {
  if (Object.hasOwn(ENDPOINTS, route)) return ENDPOINTS[route] === true ? null : NOT_AN_ACTION;
  const action = actionOf(route);
  if (action === undefined) return NOT_AN_ACTION;
  switch (action.who) {
    case Who.Window:
      return NOT_AN_ACTION;
    case Who.Builder:
      return onlyYours(action.because ?? Because.Limit);
    case Who.Partly:
      return HELD_BY_THE_ROUTE.has(route) ? null : onlyYours(Because.Limit);
    case Who.AskFirst:
      return onlyYours(Because.Limit);
    case Who.Agent:
      return null;
  }
}

/**
 * Why an agent may not make a request, given every route Hono matched for it: each has to be open, not only the
 * one that answers, so a route a broader pattern shadows is judged too. A HEAD is matched as its GET, and a
 * request that only the global middleware matched is refused.
 */
export function agentRequestRefusal(matched: readonly MatchedRoute[]): Refusal | null {
  const routes = matched.filter((route) => !isGlobalMiddleware(route));
  if (routes.length === 0) return NOT_AN_ACTION;
  for (const { method, path } of routes) {
    const refusal = agentRefusal(`${method === 'HEAD' ? 'GET' : method} ${path}`);
    if (refusal !== null) return refusal;
  }
  return null;
}
