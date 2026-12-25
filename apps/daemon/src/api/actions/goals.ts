import { GoalAdoptInput, GoalPatch, QaChecklistItemPatch, QaChecklistQuery } from '@10db/contracts';
import { type Actions, Because, Who } from './action';

export const GOALS_ACTIONS = {
  'GET /projects/:projectId/goals': {
    name: 'goals.list',
    says: "List a project's goals with what is new in each",
    who: Who.Agent,
  },
  'GET /goals/:goalId': {
    name: 'goals.get',
    says: 'Get a goal with its criteria and tasks',
    who: Who.Agent,
  },
  'PATCH /goals/:goalId': {
    name: 'goals.edit',
    says: "Change a goal's words and its unproven criteria",
    did: "changed a goal's words or criteria",
    who: Who.Agent,
    body: { kind: 'json', schema: GoalPatch },
  },
  'GET /goals/:goalId/digest': {
    name: 'goals.get-digest',
    says: "Get a goal's digest of what changed",
    who: Who.Agent,
  },
  'POST /projects/:projectId/goals/adopt': {
    name: 'goals.adopt',
    says: 'Turn a goal brief into a draft goal with its tasks',
    did: 'turned a goal brief into a draft goal with its tasks',
    who: Who.Agent,
    body: { kind: 'json', schema: GoalAdoptInput },
    dryRun: true,
  },
  'POST /goals/:goalId/remove-draft': {
    name: 'goals.remove-draft',
    says: 'Remove a draft goal and its tasks before any has started',
    did: 'removed a draft goal and its tasks',
    who: Who.AskFirst,
  },
  'POST /goals/:goalId/discuss': {
    name: 'goals.discuss',
    says: 'Open a planning session that starts from a goal',
    did: 'opened a planning session that starts from a goal',
    who: Who.Agent,
  },
  'GET /goals/:goalId/shape': {
    name: 'goals.get-plan',
    says: 'Find the Plan that made a goal',
    who: Who.Agent,
  },
  'GET /projects/:projectId/qa-checklist': {
    name: 'goals.list-steps-to-try',
    says: 'List the steps to try by hand for a goal or a project',
    who: Who.Agent,
    query: QaChecklistQuery,
  },
  'PATCH /qa-checklist/:itemId': {
    name: 'goals.tick-step-to-try',
    says: 'Tick a step off as tried, or open it again',
    who: Who.Builder,
    because: Because.Approval,
    body: { kind: 'json', schema: QaChecklistItemPatch },
  },
} as const satisfies Actions;
