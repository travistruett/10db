import { type Action, type Actions, Who } from './action';
import { ACCOUNTS_ACTIONS } from './accounts';
import { APP_SETUP_ACTIONS } from './app-setup';
import { APPS_ACTIONS } from './apps';
import { BOARD_ACTIONS } from './board';
import { CONNECTIONS_ACTIONS } from './connections';
import { EVALS_ACTIONS } from './evals';
import { GOALS_ACTIONS } from './goals';
import { INBOX_ACTIONS } from './inbox';
import { KNOWLEDGE_ACTIONS } from './knowledge';
import { LIMITS_ACTIONS } from './limits';
import { MODELS_ACTIONS } from './models';
import { PLANS_ACTIONS } from './plans';
import { PROJECTS_ACTIONS } from './projects';
import { RADAR_ACTIONS } from './radar';
import { RUNS_ACTIONS } from './runs';
import { SESSIONS_ACTIONS } from './sessions';
import { SETTINGS_ACTIONS } from './settings';
import { SHARING_ACTIONS } from './sharing';
import { TASKS_ACTIONS } from './tasks';
import { WINDOW_ACTIONS } from './window';
import { WORKBENCH_ACTIONS } from './workbench';

const TABLE = {
  ...PROJECTS_ACTIONS,
  ...APP_SETUP_ACTIONS,
  ...APPS_ACTIONS,
  ...TASKS_ACTIONS,
  ...BOARD_ACTIONS,
  ...RUNS_ACTIONS,
  ...WORKBENCH_ACTIONS,
  ...GOALS_ACTIONS,
  ...KNOWLEDGE_ACTIONS,
  ...PLANS_ACTIONS,
  ...SESSIONS_ACTIONS,
  ...INBOX_ACTIONS,
  ...RADAR_ACTIONS,
  ...EVALS_ACTIONS,
  ...ACCOUNTS_ACTIONS,
  ...MODELS_ACTIONS,
  ...LIMITS_ACTIONS,
  ...SHARING_ACTIONS,
  ...CONNECTIONS_ACTIONS,
  ...SETTINGS_ACTIONS,
  ...WINDOW_ACTIONS,
};

/**
 * What can be done in 10db, and who may do it: one entry for every route the daemon serves, split into files by
 * area. The gate (`gate.ts`) asks it once per request, `GET /actions` lists it, and render-reads.test.ts fails for a
 * route with no entry.
 *
 * Four groups stay the builder's: sign-ins and secrets, who can reach this Mac or answer for the builder, what
 * loosens agents' limits, and approvals meant for the builder. Everything else is open to an agent.
 */
export const ACTIONS: Actions = TABLE;

type Table = typeof TABLE;

/** The routes an agent may call only once it has been told what goes. */
export type AskFirstRoute = {
  [Route in keyof Table]: Table[Route]['who'] extends typeof Who.AskFirst ? Route : never;
}[keyof Table];

export function isAskFirst(route: string): route is AskFirstRoute {
  const table: Readonly<Record<string, Action>> = ACTIONS;
  return Object.hasOwn(table, route) && table[route]?.who === Who.AskFirst;
}
