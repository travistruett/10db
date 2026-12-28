import type { SkillTool } from '@10db/agent-skill';
import { BuilderToolName } from '@10db/contracts';

/** One call of a command tool, sent as printed once each `<…>` is filled in. */
interface Call {
  readonly tool: SkillTool;
  readonly with: {
    readonly command: string;
    readonly args?: readonly string[];
    readonly input?: Readonly<Record<string, unknown>>;
    readonly cwd?: string;
  };
  /** When to make the call, or what it answers, where the call alone doesn't say. */
  readonly note?: string;
}

const reads = (command: string, ...args: string[]): Call => ({
  tool: 'tendb_read',
  with: { command, args },
});
const runs = (command: string, ...args: string[]): Call => ({
  tool: 'tendb_run',
  with: { command, args },
});
const does = (action: string, input: Readonly<Record<string, unknown>>, note?: string): Call => ({
  tool: 'tendb_run',
  with: { command: 'do', args: [action], input },
  ...(note === undefined ? {} : { note }),
});

/** A client may start the bridge in any folder, so `context` is given the caller's own. */
const CONTEXT: Call = {
  tool: 'tendb_read',
  with: { command: 'context', cwd: '<your working folder, as an absolute path>' },
  note: 'It lists the project of that folder with its areas, kinds and open tasks.',
};

/**
 * The names a client's notes may still hold for what the commands do. Each is answered with the calls that do its
 * work, in order, and does nothing itself.
 */
const CALLS_FOR: Readonly<Record<BuilderToolName, readonly Call[]>> = {
  [BuilderToolName.ListProjects]: [CONTEXT],
  [BuilderToolName.ListKinds]: [CONTEXT],
  [BuilderToolName.ListTasks]: [CONTEXT],
  [BuilderToolName.ListGoals]: [reads('goals', '<projectId>')],
  [BuilderToolName.GetGoal]: [reads('goals', '<projectId>', '<goalId>')],
  [BuilderToolName.CreateTask]: [runs('create', '<projectId>', '<draft.json>')],
  [BuilderToolName.EditTask]: [runs('edit', '<taskId>', '<patch.json>')],
  [BuilderToolName.RemoveTask]: [runs('remove', '<taskId>')],
  [BuilderToolName.StartTask]: [runs('start', '<taskId>')],
  [BuilderToolName.MoveTask]: [runs('move', '<taskId>', '<column name|state>')],
  [BuilderToolName.RunNext]: [runs('next', '<taskId>')],
  [BuilderToolName.ListInbox]: [reads('inbox')],
  [BuilderToolName.StartShape]: [
    does(
      'sessions.create',
      { projectId: '<projectId>', model: null, tabPosition: 0, plan: true },
      "It answers the session: its id is the chatId below, beside its conversationId. A null model is the project's own.",
    ),
    {
      ...runs('do', 'sessions.add-file', '--id', 'chatId=<chatId>', '--file', '<path>'),
      note: 'Once for each file; with none, leave this call and fileId out. It answers the id for fileId below.',
    },
    does(
      'sessions.send-message',
      { conversationId: '<conversationId>', text: '<the summary>', fileId: ['<fileId>'] },
      "The summary goes here, and the session's first turn starts on it.",
    ),
  ],
  [BuilderToolName.ImportPlan]: [runs('plan-import', '<projectId>', '<bundle.json>')],
  [BuilderToolName.SearchKnowledge]: [reads('knowledge', '<projectId>', '--q', '<text>')],
  [BuilderToolName.SaveDecision]: [runs('decision', '<projectId>', '<decision.json>')],
  [BuilderToolName.SavePrinciple]: [runs('principle', '<projectId>', '<principle.json>')],
  [BuilderToolName.SupersedeKnowledge]: [
    runs('supersede', '<decisionId|principleId>', '<changes.json>'),
  ],
  [BuilderToolName.RetireKnowledge]: [
    does('knowledge.retire-principle', { id: '<principleId>', reason: '<why>' }),
  ],
  [BuilderToolName.WithdrawKnowledge]: [
    does('knowledge.withdraw-decision', { id: '<decisionId>', reason: '<why>' }, 'For a decision.'),
    does(
      'knowledge.withdraw-principle',
      { id: '<principleId>', reason: '<why>' },
      'For a principle.',
    ),
  ],
  [BuilderToolName.ListProposals]: [
    {
      tool: 'tendb_read',
      with: {
        command: 'do',
        args: ['knowledge.list-proposals'],
        input: { projectId: '<projectId>' },
      },
    },
  ],
};

/** What a call to a replaced tool is told; null for a name the bridge never had. */
export function replacedToolText(name: string): string | null {
  const tool = Object.values(BuilderToolName).find((each) => each === name);
  if (tool === undefined) return null;
  return [
    `Nothing was done: commands do the work of ${name}. Call, with each <…> filled in:`,
    ...CALLS_FOR[tool].flatMap(({ tool: by, with: input, note }) => [
      `${by} ${JSON.stringify(input)}`,
      ...(note === undefined ? [] : [`  ${note}`]),
    ]),
    'The command help with a command in args gives its fields and options; action with the name of an action gives its input.',
  ].join('\n');
}
