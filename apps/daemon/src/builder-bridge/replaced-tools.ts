import { BuilderToolName } from '@10db/contracts';

/**
 * The bridge once listed a tool per job, and a client's notes may still name one. Each is answered with the
 * command that does its work, and does nothing.
 */
const COMMAND_FOR: Readonly<Record<BuilderToolName, string>> = {
  [BuilderToolName.ListProjects]: 'context',
  [BuilderToolName.ListKinds]: 'context',
  [BuilderToolName.ListTasks]: 'context',
  [BuilderToolName.ListGoals]: 'goals <projectId>',
  [BuilderToolName.GetGoal]: 'goals <projectId> <goalId>',
  [BuilderToolName.CreateTask]: 'create <projectId> <draft.json>',
  [BuilderToolName.EditTask]: 'edit <taskId> <patch.json>',
  [BuilderToolName.RemoveTask]: 'remove <taskId>',
  [BuilderToolName.StartTask]: 'start <taskId> [--fresh]',
  [BuilderToolName.MoveTask]: 'move <taskId> <column name|state>',
  [BuilderToolName.RunNext]: 'next <taskId>',
  [BuilderToolName.ListInbox]: 'inbox',
  [BuilderToolName.StartShape]: 'do sessions.create, with plan true in its input',
  [BuilderToolName.ImportPlan]: 'plan-import <projectId> <bundle.json>',
  [BuilderToolName.SearchKnowledge]: 'knowledge <projectId> --q <text>',
  [BuilderToolName.SaveDecision]: 'decision <projectId> <decision.json>',
  [BuilderToolName.SavePrinciple]: 'principle <projectId> <principle.json>',
  [BuilderToolName.SupersedeKnowledge]: 'supersede <decisionId|principleId> <changes.json>',
  [BuilderToolName.RetireKnowledge]: 'do knowledge.retire-principle',
  [BuilderToolName.WithdrawKnowledge]:
    'do knowledge.withdraw-decision, or do knowledge.withdraw-principle',
  [BuilderToolName.ListProposals]: 'do knowledge.list-proposals',
};

/** What a call to a replaced tool is told; null for a name the bridge never had. */
export function replacedToolText(name: string): string | null {
  const tool = Object.values(BuilderToolName).find((each) => each === name);
  return tool === undefined
    ? null
    : `Nothing was done: ${name} is now a command. Call tendb_read or tendb_run with ${COMMAND_FOR[tool]}`;
}
