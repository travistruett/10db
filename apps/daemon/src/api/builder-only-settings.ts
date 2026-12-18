import { Answerer, JudgeDecision, type JudgeConfigPatch, type ProjectPatch } from '@10db/contracts';
import { isGlobalMiddleware } from './agent-skill-access';
import { answererOfRequest } from './answerer';
import type { Principal } from './principal';

// Letting agents do more is the builder's own act. A setting that widens what agents may do is
// changed only by a call the builder makes: the window's or a paired device's token, sent with the
// builder's answerer header. A token alone is not enough, because the window's token can reach a
// process an agent drives. A route, project field or judge decision added later that lets agents
// do more is named here in the same change.
//
// Keys are `<METHOD> <path as registered>`; each value says what the route widens.

export const BUILDER_ONLY_SETTINGS = {
  'PUT /settings/lane-permissions': "auto mode for every lane's sessions",
  'PUT /settings/inbox-delegation': "which of the builder's Inbox cards an agent may answer",
  'PUT /settings/trust': 'the trust switches every session runs under',
  'PUT /settings/agent-skill': 'whether sessions get the 10db-task skill and its token',
  'POST /settings/trust/mcp-servers/approve': "the builder's own MCP servers sessions may load",
  'POST /settings/trust/mcp-sign-ins': 'an MCP server sessions may sign in to',
  'POST /settings/connect/:service': 'a service sessions may reach',
  'PUT /projects/:projectId/integrations/linear/reads': 'the Linear credential 10db may read with',
  'POST /projects/:projectId/integrations/linear/reads/check':
    "a live read of the project's Linear issues",
  'PUT /projects/:projectId/trust': "a project's trust switches",
  'PUT /projects/:projectId/repo-mcp-servers/:name':
    "a project's own MCP servers sessions may load",
  'PUT /projects/:projectId/live-systems': 'which live systems agents may write to',
  'POST /projects/:projectId/onboarding/commit':
    'the 10db.json committed to a project, which sets what its copies run',
  'POST /projects/:projectId/onboarding/allow-hosts': 'a network host sessions may reach',
  'POST /projects/:projectId/onboarding/keep-hosts': 'a network host sessions may reach',
  'POST /projects/:projectId/precedents/answer': 'a standing approval for a kind of call',
  'POST /projects/:projectId/network-hosts': 'a network host sessions may reach',
  'PATCH /projects/:projectId/precedents/:precedentId': 'a standing approval for a kind of call',
  'PATCH /chats/:chatId': "a chat's full access",
  'POST /chats/:chatId/second-opinions/draft': 'what a chat sends to another model',
  'PATCH /second-opinions/:id': 'what a chat sends to another model, and where',
  'POST /second-opinions/:id/ask': 'sending a chat to another model on another account',
  'POST /second-opinions/:id/cancel': 'a second opinion under way',
  'POST /second-opinions/:id/again': 'sending a chat to another model on another account',
  'POST /workstreams/:id/skips/run': 'calls an unattended run skipped because they crossed a limit',
  'POST /judge/replay': 'sending the text of logged decisions to other decision models',
} as const satisfies Record<string, string>;

/** What a builder-only setting says to any other caller. */
export const BUILDER_ONLY_SETTING_REFUSAL = {
  error: 'forbidden',
  message:
    'Only you can change this, in the 10db app or on a paired device: it widens what agents may do',
} as const;

/** The project fields that widen what agents may run or reach. */
export const BUILDER_ONLY_PROJECT_FIELDS = [
  'allowedCommands',
  'sandboxLoopback',
  'sandboxDocker',
] as const satisfies readonly (keyof ProjectPatch)[];

/** The judge decisions that decide whether a call crosses a limit. */
export const BUILDER_ONLY_JUDGE_DECISIONS = [
  JudgeDecision.CrossesLimit,
  JudgeDecision.CrossesLimitSecond,
] as const;

interface MatchedRoute {
  readonly method: string;
  readonly path: string;
}

/** Whether any route Hono matched for a request is a builder-only setting. */
export function builderOnlySetting(matched: readonly MatchedRoute[]): boolean {
  return matched.some(
    (route) =>
      !isGlobalMiddleware(route) &&
      Object.hasOwn(BUILDER_ONLY_SETTINGS, `${route.method} ${route.path}`),
  );
}

/** Whether a parsed project patch names a field that widens what agents may do. */
export function builderOnlyProjectPatch(patch: ProjectPatch): boolean {
  return BUILDER_ONLY_PROJECT_FIELDS.some((field) => Object.hasOwn(patch, field));
}

/** Whether a parsed judge patch changes how the limits judge decides. */
export function builderOnlyJudgePatch(patch: JudgeConfigPatch): boolean {
  const decisions = patch.decisions;
  return (
    decisions !== undefined &&
    BUILDER_ONLY_JUDGE_DECISIONS.some((decision) => Object.hasOwn(decisions, decision))
  );
}

/** Whether a call is the builder's own: their window's or a paired device's, saying it is the builder. */
export function isBuilderCall(header: string | undefined, principal: Principal): boolean {
  return answererOfRequest(header, principal) === Answerer.Builder;
}
