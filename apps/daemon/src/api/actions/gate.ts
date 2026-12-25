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

export interface MatchedRoute {
  readonly method: string;
  readonly path: string;
}

/** A matched route as the table names it. A HEAD is matched as its GET. */
export const routeKey = ({ method, path }: MatchedRoute): string =>
  `${method === 'HEAD' ? 'GET' : method} ${path}`;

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

function decoded(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    // Not an escape after all: the route reads it the same way.
    return part;
  }
}

/** An action a request runs, with what its path holds by the name of each parameter. */
export interface AgentChange {
  readonly action: Action;
  /** What the agent did, in the table's words. */
  readonly did: string;
  readonly params: Readonly<Record<string, string>>;
}

/**
 * What an agent's request changes, for Activity to tell: null for a read, for an action that leaves its own line
 * and for a route that is no action. The first route Hono matched is the one that answers.
 */
export function agentChangeOf(matched: readonly MatchedRoute[], path: string): AgentChange | null {
  const first = matched.find((each) => !isGlobalMiddleware(each));
  if (first === undefined || first.method === 'GET' || first.method === 'HEAD') return null;
  const action = actionOf(`${first.method} ${first.path}`);
  // Only a change that Activity tells has the words for it.
  if (action?.did === undefined) return null;
  const given = path.split('/');
  const params: Record<string, string> = {};
  for (const [at, part] of first.path.split('/').entries())
    if (part.startsWith(':')) params[part.slice(1)] = decoded(given[at] ?? '');
  return { action, did: action.did, params };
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
    // An action that asks first is asked about after the gate (`ask-first.ts`), and a partly open one's own route
    // refuses what stays the builder's.
    case Who.AskFirst:
    case Who.Partly:
    case Who.Agent:
      return null;
  }
}

/**
 * Why an agent may not make a request, given every route Hono matched for it: each has to be open, not only the
 * one that answers, so a route a broader pattern shadows is judged too. A request that only the global
 * middleware matched is refused.
 */
export function agentRequestRefusal(matched: readonly MatchedRoute[]): Refusal | null {
  const routes = matched.filter((route) => !isGlobalMiddleware(route));
  if (routes.length === 0) return NOT_AN_ACTION;
  for (const route of routes) {
    const refusal = agentRefusal(routeKey(route));
    if (refusal !== null) return refusal;
  }
  return null;
}
