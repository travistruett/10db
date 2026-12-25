import type { ProjectPatch } from '@10db/contracts';

// The routes the 10db-task skill's token reaches on the main listener. The skill's token passes the
// auth matrix like the window's, so it is refused every route not named here: a route added later
// stays closed to it until someone names it, with the command that calls it, or the 10db-builder MCP
// tool that stands for it (`builder/server.ts` holds each tool to this list). Every other route the
// daemon serves is named in `agent-skill-refused.ts`, and render-reads.test.ts fails while a served
// route is in neither list.
//
// A request is allowed only when every route Hono matched for it is named here, not only the one
// that answers, so a route a broader pattern shadows is judged too. The global middleware
// (`base.use('*')`) matches every request and is left out of that judgement. Keys are
// `<METHOD> <path as registered>`; a HEAD is matched as its GET.

export const AGENT_SKILL_ALLOWED = {
  'GET /health': 'none; it is open to every caller before any token is checked',
  'GET /agent-skill': 'context, project',
  'GET /projects': 'context, project, goals and every command that names a project',
  'GET /projects/:projectId/tasks': 'context, goals, linked, tasks',
  'GET /projects/:projectId/board-columns': 'move',
  'GET /projects/:projectId/knowledge': 'knowledge',
  'GET /projects/:projectId/goals': 'context, goals',
  'GET /projects/:projectId/evals': 'evals',
  'GET /tasks/:taskId': "task, move, join and the commands that find a task's project",
  // Counts and categories only; the task's raw screens, pictures and design checks stay refused.
  'GET /tasks/:taskId/picture-summary': 'pictures',
  'GET /kinds': 'context, create, edit',
  'GET /accounts': 'project',
  'GET /inbox': 'inbox, inbox-item, overview',
  'GET /goals/:goalId': 'goals',
  'GET /workstreams': 'workstreams, overview, batch --runs',
  'GET /workstreams/:id': 'workstream',
  'GET /projects/:projectId/batches': 'batches, overview, batch',
  'GET /status': 'status, overview',
  'GET /admission': 'status, overview',
  'GET /night-report': 'report',
  'GET /projects/:projectId/proposals': 'none; the list_proposals tool',
  // Each of its tools is held to the route it stands for. Starting a Shape has no other route.
  'ALL /builder/mcp': 'none; the 10db-builder MCP server',

  // Writes a file holding no secrets into a folder that is already there, and never over another.
  'POST /settings/export': 'export',
  'POST /projects/:projectId/tasks': 'create',
  'POST /projects/:projectId/batches': 'join',
  'POST /projects/:projectId/decisions': 'decision',
  'POST /projects/:projectId/principles': 'principle',
  'POST /projects/:projectId/goals/adopt': 'goal',
  'POST /projects/:projectId/plans/import': 'plan-import',
  'PUT /projects/:projectId/evals/manifest': 'evals, recording a manifest',
  // A live run bills the account 10db picks (the project's when it can pay for the suite's key), at the default
  // cap or lower: the handlers refuse the skill a named account or a higher cap. Stop stays the builder's.
  'GET /projects/:projectId/evals/:suiteKey/live': 'eval-run, reading the preview it starts from',
  'GET /projects/:projectId/evals/:suiteKey/live/billing': 'eval-run, reading the default cap',
  'POST /projects/:projectId/evals/:suiteKey/live/runs': 'eval-run',
  'GET /projects/:projectId/evals/live/runs': 'eval-runs',
  'PATCH /projects/:projectId': 'hazards, adding to them (its body is limited to hazards)',

  'POST /tasks/:taskId/attachments': 'create, edit with --attach',
  'POST /tasks/:taskId/remove': 'remove',
  'POST /tasks/:taskId/start': 'start',
  'POST /tasks/:taskId/move': 'move',
  'POST /tasks/:taskId/close': 'close',
  'POST /tasks/:taskId/run-next': 'next',
  'POST /tasks/:taskId/hold': 'hold',
  'PATCH /tasks/:taskId': 'edit',

  'POST /batches/:batchId/ship': 'ship',
  'POST /batches/:batchId/abandon': 'abandon',
  'POST /workstreams/:id/cancel': 'cancel',
  'POST /workstreams/:id/retry': 'retry',
  'POST /inbox/:id/answer': 'answer',
  'POST /decisions/:id/supersede': 'supersede',
  'POST /principles/:id/supersede': 'supersede',
  'POST /principles/:id/retire': 'none; the retire_knowledge tool',
  'POST /decisions/:id/withdraw': 'none; the withdraw_knowledge tool',
  'POST /principles/:id/withdraw': 'none; the withdraw_knowledge tool',
} as const satisfies Record<string, string>;

/** What a route the skill doesn't use says to the skill's token. */
export const AGENT_SKILL_REFUSAL = {
  error: 'forbidden',
  message: "Only the builder's own 10db app can do this, not the 10db-task skill",
} as const;

/** The project fields the skill may change: it adds hazards, and every other field decides what 10db runs or how. */
export const AGENT_SKILL_PROJECT_FIELDS = [
  'hazards',
] as const satisfies readonly (keyof ProjectPatch)[];

interface MatchedRoute {
  readonly method: string;
  readonly path: string;
}

/** Whether a matched route is the global middleware every request passes through (`base.use('*')`). */
export function isGlobalMiddleware(route: MatchedRoute): boolean {
  return route.method === 'ALL' && route.path === '/*';
}

/** Whether the skill's token may reach a request, given every route Hono matched for it. */
export function agentSkillMay(matched: readonly MatchedRoute[]): boolean {
  const routes = matched.filter((route) => !isGlobalMiddleware(route));
  return (
    routes.length > 0 &&
    routes.every((route) =>
      Object.hasOwn(
        AGENT_SKILL_ALLOWED,
        `${route.method === 'HEAD' ? 'GET' : route.method} ${route.path}`,
      ),
    )
  );
}

/** Whether a parsed project patch changes only the fields the skill may change. */
export function agentSkillMayPatchProject(patch: ProjectPatch): boolean {
  const allowed: readonly string[] = AGENT_SKILL_PROJECT_FIELDS;
  return Object.keys(patch).every((key) => allowed.includes(key));
}
