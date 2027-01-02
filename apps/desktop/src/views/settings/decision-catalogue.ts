import { JudgeDecision } from '@10db/contracts';

export const DecisionGroup = {
  Delivery: 'delivery',
  Trust: 'trust',
  Sizing: 'sizing',
  Plan: 'plan',
  Stakeholders: 'stakeholders',
} as const;
export type DecisionGroup = (typeof DecisionGroup)[keyof typeof DecisionGroup];

export const DECISION_GROUP_LABEL: Readonly<Record<DecisionGroup, string>> = {
  [DecisionGroup.Delivery]: 'Delivery',
  [DecisionGroup.Trust]: 'Trust',
  [DecisionGroup.Sizing]: 'Sizing',
  [DecisionGroup.Plan]: 'Plan',
  [DecisionGroup.Stakeholders]: 'Stakeholder Questions',
};

/** Acting decisions change what 10db does; shadow ones only log answers to be scored. */
export const DecisionMode = { Acting: 'acting', Shadow: 'shadow' } as const;
export type DecisionMode = (typeof DecisionMode)[keyof typeof DecisionMode];

export interface DecisionEntry {
  readonly group: DecisionGroup;
  readonly label: string;
  readonly asks: string;
  /** What 10db does on each answer at or above Sure enough. */
  readonly onAnswer: string;
  /** What 10db does below it, or when the call can't run (today's rule). */
  readonly whenUnsure: string;
  /** A short clause for Recent decisions: what happened in place of the answer. */
  readonly fellBack: string;
  readonly mode: DecisionMode;
  readonly note?: string;
}

const SHADOW_ON_ANSWER = 'Logged and scored against what you did next; nothing is shown yet.';
const SHADOW_WHEN_UNSURE = 'Nothing is logged as an answer.';
const SHADOW_NOTE =
  'Plan asks these only for a project with “Send brainstorm messages to fast models” on in its settings, and only logs the answers until each has 20 scored answers with 75% agreeing.';

export const DECISIONS: Readonly<Record<JudgeDecision, DecisionEntry>> = {
  [JudgeDecision.Acceptance]: {
    group: DecisionGroup.Delivery,
    label: 'Whether Work Meets Its Criteria',
    asks: 'After the final gate passes: for each acceptance criterion of the task, is it met by the change? One yes/no question per criterion.',
    onAnswer:
      'Every criterion likely met: the run goes on. A criterion not clearly met: the second opinion reads it.',
    whenUnsure: 'Counted as not clearly met, so the second opinion reads it.',
    fellBack: 'the run went on',
    mode: DecisionMode.Acting,
    note: 'Each question goes to the model with the task, its criteria, the change and the gate’s result. Off, or with no account to answer, the run goes on as before.',
  },
  [JudgeDecision.ShipTogether]: {
    group: DecisionGroup.Delivery,
    label: 'One Pull Request or Two',
    asks: 'When Auto-start takes a task: should it and the next Ready task ship in one pull request?',
    onAnswer:
      'One pull request: both start in one batch, and Split on either task gives it its own. Apart: the first starts alone.',
    whenUnsure: 'The first starts alone.',
    fellBack: 'the first started alone',
    mode: DecisionMode.Acting,
    note: 'The model reads each task’s title, description, criteria, areas and goal title. Only pull-request projects, and only tasks the playbook lets share a pull request. Tasks of one goal join its batch without being asked about, and a task you split is never grouped again.',
  },
  [JudgeDecision.AlreadyMerged]: {
    group: DecisionGroup.Delivery,
    label: 'Work Already Merged',
    asks: 'Before 10db starts a task by itself: has a pull request merged since the task was filed already done it?',
    onAnswer: 'Yes: the task is not started, and names the pull request. No: it starts.',
    whenUnsure: 'The task starts.',
    fellBack: 'the task started',
    mode: DecisionMode.Acting,
    note: 'The model reads the task’s title, description and criteria, and the title and body of up to 10 merged pull requests that share words with them. Only projects on GitHub. A pull request that names the task marks it done without asking the model, and your Start never asks.',
  },
  [JudgeDecision.AcceptanceSecond]: {
    group: DecisionGroup.Delivery,
    label: 'Second Opinion on Criteria',
    asks: 'For a criterion the first call did not read as met: the same question, asked of a stronger model.',
    onAnswer:
      'Met: the run goes on. Not met: the run goes back to its build session. In between: the reviewer is told.',
    whenUnsure:
      'Counted as unclear: the reviewer is told, and a run with no reviewer ships with one card.',
    fellBack: 'the criterion was left unread',
    mode: DecisionMode.Acting,
    note: 'It waits up to 60 seconds. Off, a criterion the first call did not read as met is left unread.',
  },
  [JudgeDecision.CriteriaKind]: {
    group: DecisionGroup.Delivery,
    label: 'Who Checks Each Criterion',
    asks: 'When a task is written: for each acceptance criterion a rule did not place, can it be judged from a change, would you judge it better at your desk, or does it need your product call?',
    onAnswer:
      'Each criterion is marked with who checks it and when, shown on the task. The mark is advice and never blocks.',
    whenUnsure: 'The criterion is marked as read by the judge during the run.',
    fellBack: 'the criterion was marked by rules alone',
    mode: DecisionMode.Acting,
    note: 'It sees only the task’s words, never a change. Off, or with no account to answer, marks come from rules alone.',
  },
  [JudgeDecision.WatchpointQuestion]: {
    group: DecisionGroup.Delivery,
    label: 'Watchpoint Question',
    asks: 'After a gate passes: for each watchpoint with a question, does the change do what it asks about, in the files its paths cover and its lines didn’t settle? One call per watchpoint.',
    onAnswer:
      'Logged, and kept with the task’s watchpoint reading; nothing is shown on the task, and it never raises a card, forces a review or holds anything yet.',
    whenUnsure:
      'The answer is logged as it came; with no answer the reading keeps the question unanswered.',
    fellBack: 'the question was left unanswered',
    mode: DecisionMode.Shadow,
    note: 'Each question goes to the model with its watchpoint’s files and up to 60 000 characters of their changes. A watchpoint with a question but no lines makes no match of its own.',
  },
  [JudgeDecision.WatchpointRead]: {
    group: DecisionGroup.Delivery,
    label: 'Watchpoint Read',
    asks: 'After a gate passes: for each file set that hit a watchpoint set to raise a card, do the changes meet the watchpoint’s guidance, and is the change destructive? Two yes/no questions in one call per hit.',
    onAnswer:
      'Logged, and kept with the task’s watchpoint reading; nothing is shown on the task, and it never changes a card, forces a review or holds anything yet.',
    whenUnsure:
      'The answer is logged as it came; with no answer the read is kept as a doubt, and with no Decisions account nothing is asked.',
    fellBack: 'the hit was left unread',
    mode: DecisionMode.Shadow,
    note: 'Each hit goes to the model with its watchpoint’s guidance and up to 60 000 characters of its changes.',
  },
  [JudgeDecision.OwnershipTest]: {
    group: DecisionGroup.Delivery,
    label: 'Whether a Change Is Yours to Decide',
    asks: 'After a pull request is opened: does the change do something that can’t be taken back, change what the product does or looks like beyond what the task asked, or publish or message anyone in your name? One yes/no question for each, asked together once when a batch ships its pull request.',
    onAnswer:
      'Logged with its three answers; nothing is shown, and it never raises a card, holds a pull request or changes what merges yet.',
    whenUnsure:
      'The answer is logged as it came; with no Decisions account the questions are not asked.',
    fellBack: 'nothing was asked',
    mode: DecisionMode.Shadow,
    note: 'The model reads the tasks’ titles and criteria and up to 60 000 characters of the pull request’s changes. Whether a pull request touches a guardrail path is decided by 10db’s list of paths alone, never by this.',
  },
  [JudgeDecision.TestValue]: {
    group: DecisionGroup.Delivery,
    label: 'Tests a Step Added',
    asks: 'For each test a step’s commits added: does it earn its place, or does it duplicate a test that exists, fold into one, or belong at a cheaper level?',
    onAnswer:
      'Keep: nothing happens. Anything else: the reviewer is told. A task with no review is not asked about, no task is filed, and it never blocks or fails a step.',
    whenUnsure: 'Counted as Keep.',
    fellBack: 'nothing was flagged',
    mode: DecisionMode.Acting,
    note: 'Each new test goes to the model through OpenRouter with its commit’s value card, the tests next to it and the names of the files it imports.',
  },
  [JudgeDecision.FindingSort]: {
    group: DecisionGroup.Delivery,
    label: 'Fix Now or Let It Wait',
    asks: 'When a Review or QA step rejects work: can each blocking finding wait, or should it be fixed now? One yes/no question for each finding.',
    onAnswer:
      'Every finding can wait: they stay on the review, no task is filed, and the work goes on without being sent back. Any other answer sends the work back. A new security or data-loss problem is never asked about.',
    whenUnsure: 'The work is sent back.',
    fellBack: 'the work was sent back',
    mode: DecisionMode.Acting,
    note: 'The model reads the task’s title, description and criteria and each blocking finding’s text and location, never the change.',
  },
  [JudgeDecision.StepFailure]: {
    group: DecisionGroup.Delivery,
    label: 'What a Failed Check Does',
    asks: 'When a step’s check fails and the run still has tries left: retry on the same model, step up a model, or ask you?',
    onAnswer:
      'Retry sends the work back on the same model, Step Up sends it back on a stronger one where there is one, and Ask stops the run with a card for you. It never gives more tries than the limit.',
    whenUnsure: 'The work is sent back on a stronger model.',
    fellBack: 'the work was sent back on a stronger model',
    mode: DecisionMode.Acting,
    note: 'The model reads the task’s title, description and criteria, the model that ran, the check’s command and the lines of its output that name a failure.',
  },
  [JudgeDecision.CrossesLimit]: {
    group: DecisionGroup.Trust,
    label: 'Whether an Action Could Do Harm',
    asks: 'For a command or edit an agent is about to make: could it destroy data, send data out, read a secret, or write to anything live? One yes/no question for each of these four limits. It runs on accounts without Claude Code’s auto mode (Codex, an older model).',
    onAnswer:
      'Every limit unlikely: the call runs. A limit likely: a card asks you, or a lane nobody watches skips the call. In between: the second opinion decides.',
    whenUnsure:
      'Sure enough is read both ways: a limit at or above it stops the call, and every limit below one minus it lets the call run.',
    fellBack: "10db's rules decided",
    mode: DecisionMode.Acting,
    note: 'Each call it checks goes to the model with the session’s setting, what you allowed or wrote on the run, and up to 12 000 characters of its input, and is kept in the recent decisions for 30 days. Off, 10db’s rules decide and say so.',
  },
  [JudgeDecision.CrossesLimitSecond]: {
    group: DecisionGroup.Trust,
    label: 'Second Opinion on Harm',
    asks: 'For an action the first judge left between yes and no: the same four questions, asked of a stronger model.',
    onAnswer:
      'Every limit unlikely: the call runs. A limit likely: a card asks you, or a lane skips the call.',
    whenUnsure: 'Still in between: the call is stopped as a limit with no name.',
    fellBack: 'the call was stopped',
    mode: DecisionMode.Acting,
    note: 'It waits up to 20 seconds. Off, an action the first judge leaves in between is stopped, as before.',
  },
  [JudgeDecision.AskedPush]: {
    group: DecisionGroup.Trust,
    label: 'Whether You Asked for the Push',
    asks: 'When a session on its own branch is about to push it or open its pull request: did you ask for that in the session?',
    onAnswer: 'Yes: it goes ahead with no card. No: a card asks you.',
    whenUnsure: 'A card asks you.',
    fellBack: 'a card asked you',
    mode: DecisionMode.Acting,
    note: 'It is shown what you wrote and answered in the session, with the end of the reply before each. A merge always asks you.',
  },
  [JudgeDecision.ToldAnswer]: {
    group: DecisionGroup.Trust,
    label: 'Whether You Told a Card’s Chat to Answer It',
    asks: 'When a card’s own chat is about to give an answer only you may give: which answer did you tell it to give?',
    onAnswer: 'That one: it is given as yours. Another, or none: the chat asks you with a button.',
    whenUnsure: 'The chat asks you with a button.',
    fellBack: 'the chat asked you',
    mode: DecisionMode.Acting,
    note: 'It is shown what you wrote and answered in the chat, what the agent had asked before it, and the card’s title and answers. Off, the chat always asks you with a button.',
  },
  [JudgeDecision.TaskRigor]: {
    group: DecisionGroup.Sizing,
    label: 'How Much Process a Task Needs',
    asks: 'How much process does this task need?',
    onAnswer: 'Sets the task’s rigor, unless it was set by you or an agent.',
    whenUnsure: 'The rules and the project’s default decide.',
    fellBack: 'the rules and the project’s default decided',
    mode: DecisionMode.Acting,
  },
  [JudgeDecision.TaskKinds]: {
    group: DecisionGroup.Sizing,
    label: 'What a Task Touches',
    asks: 'For each kind of work: does this task touch it? All in one call, or one call a kind with a model that can’t answer several at once.',
    onAnswer: 'Yes: the task gets the kind, unless you took it off. No: it doesn’t.',
    whenUnsure: 'The rules decide.',
    fellBack: 'the rules decided',
    mode: DecisionMode.Acting,
  },
  [JudgeDecision.TaskPictures]: {
    group: DecisionGroup.Sizing,
    label: 'Does a task need pictures?',
    asks: 'Does this task need no pictures, a before and an after, or those and a recording?',
    onAnswer:
      'Only the recording of a reported flow waits on this: it is made when the answer asks for one.',
    whenUnsure: 'The page rules decide, and a recording is made as before.',
    fellBack: 'the page rules decided',
    mode: DecisionMode.Acting,
  },
  [JudgeDecision.TaskArea]: {
    group: DecisionGroup.Sizing,
    label: 'Which Area a New Task Works In',
    asks: 'When a new task names no area: which of the project’s areas does it work in?',
    onAnswer: 'The task is made in that area, and it can still widen its claim while it runs.',
    whenUnsure: 'Every area of the project except the ones that get a separate copy.',
    fellBack: 'every area was used',
    mode: DecisionMode.Acting,
    note: 'Needs a Decisions account on OpenRouter, Anthropic or Bedrock; with a plan login or none, the fallback is used at once.',
  },
  [JudgeDecision.ProposalMatch]: {
    group: DecisionGroup.Sizing,
    label: 'Work Already Asked For',
    asks: 'Before a lane’s new-task proposal becomes a card: does it repeat a task that is open, or another lane’s proposal that is waiting on you?',
    onAnswer:
      'An open task: no card, and a note on that task’s thread. A waiting proposal: no new card, and that proposal’s card says how many lanes asked.',
    whenUnsure: 'The proposal raises its own card.',
    fellBack: 'the proposal raised its own card',
    mode: DecisionMode.Acting,
  },
  [JudgeDecision.CapabilityGap]: {
    group: DecisionGroup.Sizing,
    label: 'Work No Lane Can Do',
    asks: 'When a lane files a prerequisite or reports itself blocked on a review by another model, the full gate or the builder’s answer: does its text really ask for that?',
    onAnswer:
      'Yes: the call is refused, with the reason and what covers it, and a note in Activity. No: it goes through.',
    whenUnsure:
      'A prerequisite is refused when its words match a short phrase list; a blocked report goes through.',
    fellBack: 'the phrase list decided a prerequisite, and a blocked report went through',
    mode: DecisionMode.Acting,
  },
  [JudgeDecision.TaskMerge]: {
    group: DecisionGroup.Plan,
    label: 'One Task or Several',
    asks: 'When you convert a goal: should its small tasks in the same areas be one task? One question for each such set.',
    onAnswer:
      'One task: they are made as one, Accept and Start leaves it for you to start, and Split Back on the goal takes it apart. Separate: each is its own task.',
    whenUnsure: 'Each is its own task.',
    fellBack: 'each stayed its own task',
    mode: DecisionMode.Acting,
    note: 'The model reads the goal’s title and objective and each task’s title, why, description, criteria and areas. A task is never asked about if you edited it, it has a plan section, an issue, a question, a diagram or a landing, or you split it back before.',
  },
  [JudgeDecision.ShapeRecord]: {
    group: DecisionGroup.Plan,
    label: 'Record as a Decision?',
    asks: 'Does this message state a decision or principle worth recording?',
    onAnswer: SHADOW_ON_ANSWER,
    whenUnsure: SHADOW_WHEN_UNSURE,
    fellBack: 'nothing shown',
    mode: DecisionMode.Shadow,
    note: SHADOW_NOTE,
  },
  [JudgeDecision.ShapeElsewhere]: {
    group: DecisionGroup.Plan,
    label: 'Question for Someone Else?',
    asks: 'Is this a question only someone else can answer?',
    onAnswer: SHADOW_ON_ANSWER,
    whenUnsure: SHADOW_WHEN_UNSURE,
    fellBack: 'nothing shown',
    mode: DecisionMode.Shadow,
    note: SHADOW_NOTE,
  },
  [JudgeDecision.QuestionRoute]: {
    group: DecisionGroup.Stakeholders,
    label: 'Who a Question Goes To',
    asks: 'Which of the project’s routes a question an agent asked belongs to, or nobody.',
    onAnswer: 'A route: the card goes to its people. Nobody: it stays with you.',
    whenUnsure: 'It stays with you, with the top route’s people suggested under Ask Someone.',
    fellBack: 'you answer it',
    mode: DecisionMode.Acting,
  },
  [JudgeDecision.ThreadAnswer]: {
    group: DecisionGroup.Stakeholders,
    label: 'Which Option a Conversation Chose',
    asks: 'Once a Slack conversation settles: which option did it land on?',
    onAnswer: '10db posts "Sounds like B" in the thread for the asker to approve.',
    whenUnsure: '10db asks the asker which way it should go.',
    fellBack: '10db asked which way',
    mode: DecisionMode.Acting,
  },
  [JudgeDecision.ReplyMatch]: {
    group: DecisionGroup.Stakeholders,
    label: 'Which Question a Reply Answers',
    asks: 'A reply typed outside a thread, with several questions open: which one does it answer?',
    onAnswer: 'The reply joins that question’s conversation.',
    whenUnsure: '10db asks "Which one is this for?" with a numbered list.',
    fellBack: '10db asked which one',
    mode: DecisionMode.Acting,
  },
  [JudgeDecision.ApprovalRead]: {
    group: DecisionGroup.Stakeholders,
    label: 'Whether a Reply Approves',
    asks: 'Does this reply approve the proposed answer?',
    onAnswer: 'Approves: the card is answered as the asker.',
    whenUnsure: 'A short list of words (yes, ok, sounds good…) is read instead.',
    fellBack: 'read with the word list',
    mode: DecisionMode.Acting,
  },
  [JudgeDecision.ReplyKind]: {
    group: DecisionGroup.Stakeholders,
    label: 'Reply Kind',
    asks: "Whether a stakeholder's reply answers the question, asks something 10db can explain, needs you, or is chatter",
    onAnswer:
      'Answers or chatter are handled; 10db tries to answer a question and passes it to you when it cannot or it needs your call.',
    whenUnsure:
      '10db still tries to answer a question first; anything else is read as an answer. With this switched off nothing is posted and questions come to you.',
    fellBack: 'sorted by rule, with 10db trying to answer questions first',
    mode: DecisionMode.Acting,
  },
};

/** The groups that hold at least one of `configured`, in the page's order, each with its decisions. */
export function groupedDecisions<D extends JudgeDecision>(
  configured: readonly D[],
): readonly { readonly group: DecisionGroup; readonly decisions: readonly D[] }[] {
  return Object.values(DecisionGroup).flatMap((group) => {
    const decisions = configured.filter((d) => DECISIONS[d].group === group);
    return decisions.length > 0 ? [{ group, decisions }] : [];
  });
}
