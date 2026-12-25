import {
  AcceptanceChoice,
  ACCOUNT_CARD_DETAIL,
  AccountCardChoice,
  Answerer,
  CARD_PROPOSED_PRINCIPLES,
  CardType,
  cardType,
  CheckChoice,
  DelegableCard,
  FeedbackChoice,
  fromAgent,
  HOOK_APPROVAL_DETAIL,
  HookApprovalChoice,
  InboxAnswerRefused,
  InboxKind,
  InboxState,
  MCP_APPROVAL_DETAIL,
  MCP_TOOL_GRANT_DETAIL,
  McpApprovalChoice,
  mintId,
  NONE_ANSWERED_BY_AGENTS,
  PARK_TASK_CHOICE,
  PASS_SIGN_OFF_CHOICE,
  PermissionChoice,
  PlanChoice,
  PRECEDENT_CARD_DETAIL,
  PrincipleVerdict,
  ProposalKind,
  ProposalStatus,
  QuestionCategory,
  SIGN_IN_OFFER,
  SignInSetupChoice,
  SourceKind,
  UNSANDBOXED_DETAIL,
  Urgency,
  WatchpointChoice,
  type AcceptanceCriterionResult,
  type AcceptanceDetail,
  type DelegationHours,
  type InboxItemDto,
  type InboxOption,
  type ProjectDto,
} from '@10db/contracts';
import {
  BUILDER_HANDLE,
  createTestStore,
  getInboxItem,
  insertInboxItem,
  insertProposal,
  insertSource,
  listDecisions,
  listInbox,
  listPermissionRules,
  listProposals,
  pageActivity,
  type Json,
  type Store,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { seedWorkstream } from '../../test/fixtures';
import { acceptedCriteria, applyAcceptanceAnswer, raiseProductCallCard } from '../acceptance';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { ESCALATED_KEY, SECRET_READ_KEY } from '../permissions';
import { AUTO_CEILING_DETAIL, AutoCeilingChoice } from './auto-ceiling-card';
import { CAUSE_SYMPTOMS, CauseChoice } from './cause-detail';
import { answeredByAgents, delegationCovers, readDelegation, setDelegation } from './delegation';
import { LATER_CHOICE } from './failed-card-choices';
import { GATE_CRASH_CARD, GateCrashAnswer } from './gate-crash-cause';
import { GateHostChoice } from './gate-host-card';
import { GUARDRAIL_HOLD_DETAIL, GuardrailPrChoice, GuardrailStrayChoice } from './guardrail-card';
import { GRANT_CALL_DETAIL, LIMIT_DETAIL, PLAIN_CALL_DETAIL } from './limit-card';
import { OUT_OF_MOVES_DETAIL, OutOfMovesChoice, OutOfMovesKind } from './out-of-moves-card';
import { PassLocalhostChoice } from './pass-localhost-card';
import { PRECEDENT_CONFLICT_DETAIL, PrecedentConflictChoice } from './precedent-card';
import { ProposalChoice } from './proposal-task';
import { REPEAT_FINDINGS_DETAIL, RepeatFindingsChoice } from './repeat-findings-detail';
import { createInboxService, type InboxService } from './service';
import { sensitiveDetail, TrustChoice } from './trusted-writes';

let now = new Date('2026-12-01T09:00:00.000Z');
let close: () => void;
let base: Store;
let state: StateStore;
let inbox: InboxService;
const controller = new AbortController();

beforeEach(() => {
  now = new Date('2026-12-01T09:00:00.000Z');
  const test = createTestStore(() => now);
  base = test.store;
  close = test.close;
  state = createStateStore(test.store, createEventBus());
  inbox = createInboxService({
    state,
    onParkedAnswer: () => undefined,
    onAcceptanceAnswer: (ctx, item, answer) => {
      applyAcceptanceAnswer(ctx, item, answer);
      return undefined;
    },
  });
});
afterEach(() => {
  close();
});

const READ_OPTIONS: InboxOption[] = [
  PermissionChoice.AllowOnce,
  PermissionChoice.AllowProject,
  PermissionChoice.AlwaysInProject,
  PermissionChoice.Deny,
].map((label) => ({ label, description: label }));

function askCard(
  ws: ReturnType<typeof seedWorkstream>,
  kind: 'permission' | 'question',
  title: string,
  body: string,
  detail: Record<string, Json>,
): InboxItemDto {
  const { item, answer } = inbox.ask({
    projectId: ws.project.id,
    workstreamId: ws.workstream.id,
    sessionId: mintId('Session'),
    kind,
    title,
    body,
    options: READ_OPTIONS,
    recommendation: null,
    category: QuestionCategory.Access,
    urgency: Urgency.Normal,
    detail,
    signal: controller.signal,
  });
  answer.catch(() => undefined);
  return item;
}

const readCard = (
  ws: ReturnType<typeof seedWorkstream>,
  toolName: string,
  summary: string,
  extra: Record<string, Json> = {},
  // The broker's body is the path asked about; cards with the same title and body fold into one.
) => askCard(ws, 'permission', `Allow ${toolName}?`, summary, { toolName, summary, ...extra });

function acceptanceCard(ws: ReturnType<typeof seedWorkstream>, tryIt: boolean): InboxItemDto {
  const criteria: AcceptanceCriterionResult[] = [
    {
      criterion: 'it works',
      verdict: 'unclear',
      note: 'read as unclear',
      standing: 'product_call',
    },
  ];
  if (!tryIt) {
    const card = state.write((ctx) =>
      raiseProductCallCard(ctx, {
        workstreamId: ws.workstream.id,
        projectId: ws.project.id,
        taskTitle: ws.task.title,
        calls: criteria,
      }),
    );
    if (card === null) throw new Error('no card was raised');
    return card;
  }
  // A Try it card is raised by the landed sweep; a stored one stays answerable.
  const detail: AcceptanceDetail = {
    criteria,
    unasked: null,
    sentBack: false,
    reviewFollows: false,
    tryIt: true,
  };
  return state.write((ctx) =>
    insertInboxItem(ctx, {
      projectId: ws.project.id,
      kind: InboxKind.Acceptance,
      title: 'Try it',
      body: 'Did it work?',
      options: [{ label: AcceptanceChoice.Accept, description: 'It works' }],
      recommendation: null,
      category: 'product',
      urgency: 'normal',
      detail,
      foldKey: null,
      targets: [{ workstreamId: ws.workstream.id, sessionId: null }],
    }),
  );
}

function delegate(
  kinds: DelegableCard[],
  project: ProjectDto | null = null,
  hours: DelegationHours | null = null,
): void {
  state.write((ctx) => setDelegation(ctx, { kinds, projectId: project?.id ?? null, hours }));
}

describe('which cards a delegation covers', () => {
  it('covers its kinds in its project or every project, until its window ends', () => {
    const ws = seedWorkstream(base);
    const other = seedWorkstream(base);
    const card = acceptanceCard(ws, false);
    const read = () => readDelegation(state.db, now.toISOString());
    delegate([DelegableCard.Acceptance], ws.project);
    const { Accept } = AcceptanceChoice;
    expect(delegationCovers(read(), card, Accept)).toBe(true);
    expect(delegationCovers(read(), acceptanceCard(other, false), Accept)).toBe(false);
    expect(
      delegationCovers(
        read(),
        readCard(ws, 'Read', '/Users/me/notes'),
        PermissionChoice.AllowProject,
      ),
    ).toBe(false);
    delegate([DelegableCard.Acceptance], null, 1);
    expect(delegationCovers(read(), acceptanceCard(other, false), Accept)).toBe(true);
    now = new Date(now.getTime() + 60 * 60 * 1000);
    expect(read()).toBe(null);
    state.write((ctx) => setDelegation(ctx, null));
    expect(read()).toBe(null);
  });
});

/** What an agent gets for one choice: stored as its own, refused, or the kind that lets it answer for the builder. */
type Outcome = 'may' | 'yours' | DelegableCard;
interface CardRow {
  readonly kind: InboxKind;
  readonly detail: Record<string, Json>;
  readonly title?: string;
  readonly answers: Readonly<Record<string, Outcome>>;
}
const { AllowOnce, Checks, Plan, ReadPermission } = DelegableCard;
const { May, Yours } = { May: 'may', Yours: 'yours' } as const;
const PERMISSION = {
  [PermissionChoice.AllowOnce]: Yours,
  [PermissionChoice.AllowWorkstream]: Yours,
  [PermissionChoice.AllowProject]: Yours,
  [PermissionChoice.AllowChat]: Yours,
  [PermissionChoice.AllowMcpServer]: Yours,
  [PermissionChoice.AlwaysInProject]: Yours,
  [PermissionChoice.Deny]: May,
} as const;
const command = (extra: Record<string, Json>): Record<string, Json> => ({
  toolName: 'Bash',
  summary: 'make fmt',
  ...extra,
});
const flag = (
  detail: Record<string, Json>,
  answers: Readonly<Record<string, Outcome>>,
): CardRow => ({ kind: InboxKind.Flag, detail, answers });
const acceptance = (tryIt: boolean): Record<string, Json> => ({
  criteria: [],
  unasked: null,
  sentBack: false,
  reviewFollows: false,
  tryIt,
});

/** Every card kind and Flag detail an agent can be asked to answer, with every choice it offers. */
const CARDS: Readonly<Record<string, CardRow>> = {
  question: {
    kind: InboxKind.Question,
    detail: {},
    answers: { 'Use zod': May, [PARK_TASK_CHOICE]: May },
  },
  'plain call': {
    kind: InboxKind.Permission,
    detail: command({ [PLAIN_CALL_DETAIL]: true }),
    answers: { ...PERMISSION, [PermissionChoice.AllowOnce]: AllowOnce },
  },
  'call no one marked plain': {
    kind: InboxKind.Permission,
    detail: command({}),
    answers: PERMISSION,
  },
  ...Object.fromEntries(
    [
      ESCALATED_KEY,
      LIMIT_DETAIL,
      GRANT_CALL_DETAIL,
      SECRET_READ_KEY,
      UNSANDBOXED_DETAIL,
      MCP_TOOL_GRANT_DETAIL,
    ].map((key): [string, CardRow] => [
      `call marked ${key}`,
      {
        kind: InboxKind.Permission,
        detail: command({ [PLAIN_CALL_DETAIL]: true, [key]: true }),
        answers: PERMISSION,
      },
    ]),
  ),
  ...Object.fromEntries(
    ['Read', 'Grep'].map((toolName): [string, CardRow] => [
      `plain ${toolName}`,
      {
        kind: InboxKind.Permission,
        detail: { toolName, summary: '/Users/me/notes' },
        answers: {
          [PermissionChoice.AllowOnce]: ReadPermission,
          [PermissionChoice.AllowProject]: ReadPermission,
          [PermissionChoice.Deny]: May,
        },
      },
    ]),
  ),
  ...Object.fromEntries(
    [ESCALATED_KEY, LIMIT_DETAIL, GRANT_CALL_DETAIL, SECRET_READ_KEY].map(
      (key): [string, CardRow] => [
        `read marked ${key}`,
        {
          kind: InboxKind.Permission,
          detail: { toolName: 'Read', summary: '/Users/me/notes', [key]: true },
          answers: PERMISSION,
        },
      ],
    ),
  ),
  // It names the call, not a path: Allow for project would answer every later read.
  'read from a session with no sandbox': {
    kind: InboxKind.Permission,
    detail: { toolName: 'Read', summary: '{"file_path":"notes"}' },
    answers: PERMISSION,
  },
  plan: {
    kind: InboxKind.Plan,
    detail: {},
    answers: { [PlanChoice.Approve]: Plan, [PlanChoice.SendBack]: May },
  },
  check: {
    kind: InboxKind.Check,
    detail: {},
    answers: { [CheckChoice.Approve]: Checks, [CheckChoice.SendBack]: May },
  },
  'ready page': {
    kind: InboxKind.Check,
    detail: {},
    answers: { [PASS_SIGN_OFF_CHOICE]: Checks },
  },
  // Handing over checks hands over Looks Right, and never the Merge that releases a hold.
  look: {
    kind: InboxKind.Watchpoint,
    detail: {},
    answers: {
      [WatchpointChoice.LooksRight]: Checks,
      [WatchpointChoice.SendBack]: May,
      [WatchpointChoice.Merge]: Yours,
    },
  },
  acceptance: {
    kind: InboxKind.Acceptance,
    detail: acceptance(false),
    answers: {
      [AcceptanceChoice.Accept]: DelegableCard.Acceptance,
      [AcceptanceChoice.Drop]: DelegableCard.Acceptance,
      [AcceptanceChoice.SendBack]: May,
    },
  },
  'try it': {
    kind: InboxKind.Acceptance,
    detail: acceptance(true),
    answers: {
      [AcceptanceChoice.Accept]: DelegableCard.TryIt,
      [AcceptanceChoice.Drop]: DelegableCard.TryIt,
      [AcceptanceChoice.SendBack]: May,
    },
  },
  feedback: {
    kind: InboxKind.Feedback,
    detail: {},
    answers: { [FeedbackChoice.MakeTask]: Yours, [FeedbackChoice.Dismiss]: Yours },
  },
  'proposed task': {
    kind: InboxKind.Proposal,
    detail: { proposalKind: ProposalKind.NewTask },
    answers: { [ProposalChoice.CreateTask]: May, [ProposalChoice.NotNow]: May },
  },
  'proposed watchpoint': {
    kind: InboxKind.Proposal,
    detail: { proposalKind: ProposalKind.Watchpoint },
    answers: { accept: Yours, reject: Yours },
  },
  'proposed principle': {
    kind: InboxKind.Proposal,
    detail: { principleId: 'prn_x' },
    answers: { [PrincipleVerdict.AcceptProject]: Yours, [PrincipleVerdict.Reject]: Yours },
  },
  'playbook report': {
    kind: InboxKind.PlaybookMoveReport,
    detail: {},
    answers: { dismissed: May },
  },
  review: { kind: InboxKind.Review, detail: {}, answers: { ok: Yours } },
  localhost: flag(
    { passLocalhost: true },
    { [PassLocalhostChoice.TurnOn]: Yours, [PassLocalhostChoice.Discard]: May },
  ),
  'network host': flag(
    { gateHost: 'example.com' },
    { [GateHostChoice.Allow]: Yours, [GateHostChoice.Later]: May },
  ),
  'MCP server': flag(
    { [MCP_APPROVAL_DETAIL]: {} },
    { [McpApprovalChoice.Approve]: Yours, [McpApprovalChoice.Deny]: May },
  ),
  'repo hook': flag(
    { [HOOK_APPROVAL_DETAIL]: {} },
    {
      [HookApprovalChoice.AllowAll]: Yours,
      [HookApprovalChoice.AllowSelected]: Yours,
      [HookApprovalChoice.KeepOff]: Yours,
      [HookApprovalChoice.Acknowledge]: Yours,
      [HookApprovalChoice.NotNow]: May,
    },
  ),
  'git trust': flag(
    { gitTrust: {} },
    { 'Trust the checkout as it is now': Yours, [LATER_CHOICE]: May },
  ),
  docker: flag({ dockerNeeded: true }, { 'Turn Docker on': Yours, 'Keep it off': Yours }),
  'stray write': flag(cardType(CardType.StrayWrite), {
    [TrustChoice.Trust]: Yours,
    [TrustChoice.Keep]: Yours,
    [TrustChoice.Dismiss]: May,
  }),
  // A git hook or .env a lane left: nothing else tells the builder it is there.
  'stray write to a sensitive path': flag(
    { ...cardType(CardType.StrayWrite), ...sensitiveDetail },
    { [TrustChoice.Trust]: Yours, [TrustChoice.Keep]: Yours, [TrustChoice.Dismiss]: Yours },
  ),
  "write in another task's files": flag(cardType(CardType.ForeignClaimWrite), {
    [TrustChoice.Trust]: Yours,
    [TrustChoice.Keep]: Yours,
    [TrustChoice.Dismiss]: May,
  }),
  'guardrail stray': flag(cardType(CardType.GuardrailStray), {
    [GuardrailStrayChoice.Keep]: Yours,
    [GuardrailStrayChoice.Revert]: May,
    [TrustChoice.Dismiss]: Yours,
  }),
  'guardrail stray from before markers': {
    ...flag({}, { [GuardrailStrayChoice.Keep]: Yours, [GuardrailStrayChoice.Revert]: May }),
    title: 'A task edited your git guard',
  },
  // Refused before a handler runs, so nothing arms the pull request.
  'guardrail pull request': flag(
    { [GUARDRAIL_HOLD_DETAIL]: {} },
    { [GuardrailPrChoice.Merge]: Yours, [GuardrailPrChoice.Close]: May },
  ),
  'skipped calls': flag(
    { skippedRun: 'wst_x' },
    { 'Run these now': Yours, 'Run and Make Routine': Yours, Dismiss: May },
  ),
  // A failed run's card also carries its skipped calls: each keeps its own rule.
  'failed run with skipped calls': flag(
    { batchCard: {}, skippedRun: 'wst_x', [CAUSE_SYMPTOMS]: {} },
    {
      Retry: May,
      'Ship without it': May,
      [CauseChoice.RetryDependency]: May,
      'Run these now': Yours,
    },
  ),
  'held run': flag(
    { heldRun: 'wst_x' },
    { 'Run These Now': Yours, 'Send Back': May, 'Cancel the Task': May },
  ),
  'precedent conflict': flag(
    { [PRECEDENT_CONFLICT_DETAIL]: 'trp_x' },
    {
      [PrecedentConflictChoice.Keep]: Yours,
      [PrecedentConflictChoice.Edit]: Yours,
      [PrecedentConflictChoice.Remove]: Yours,
    },
  ),
  'auto ceiling': flag(
    { [AUTO_CEILING_DETAIL]: {} },
    { [AutoCeilingChoice.Carry]: Yours, [AutoCeilingChoice.Wait]: May },
  ),
  account: flag(
    { [ACCOUNT_CARD_DETAIL]: {} },
    {
      [AccountCardChoice.Confirm]: Yours,
      [AccountCardChoice.RecordAgain]: Yours,
      [AccountCardChoice.Stay]: Yours,
      [AccountCardChoice.ClearModelAndMove]: Yours,
      'Continue on Work': Yours,
      'Raise cap to $200': Yours,
      [AccountCardChoice.CheckAgain]: May,
      [AccountCardChoice.Later]: May,
      [AccountCardChoice.MoveBack]: May,
      [AccountCardChoice.Resume]: May,
    },
  ),
  'out of moves, unproven': flag(
    { [OUT_OF_MOVES_DETAIL]: { kind: OutOfMovesKind.Unproven } },
    { [OutOfMovesChoice.More]: Yours, [OutOfMovesChoice.Drop]: Yours },
  ),
  'out of moves on a stalled run': flag(
    { [OUT_OF_MOVES_DETAIL]: { kind: OutOfMovesKind.Stall }, stallCard: {} },
    {
      [OutOfMovesChoice.More]: May,
      [OutOfMovesChoice.Change]: May,
      [OutOfMovesChoice.Drop]: May,
      'Cancel Run': May,
    },
  ),
  'failed task': flag(cardType(CardType.TaskFailed), { Retry: May, 'Publish it': Yours }),
  'failed run in no batch': flag({ loneRunCard: {} }, { Retry: May, [LATER_CHOICE]: May }),
  branch: flag({ branchCard: {} }, { 'Delete Branch': May, Keep: May }),
  worktree: flag(
    { worktreeCard: {} },
    {
      Retry: May,
      'Abandon batch': May,
      'Remove worktree': May,
      'Remove anyway': May,
      'Delete directory': May,
      'Remove Merged Worktrees': May,
      'Save and Clear': May,
      Keep: May,
      'Switch back': May,
      'Switch to the base branch': May,
      'Leave it': May,
    },
  ),
  'refused start': flag({ startRefused: {} }, { 'Retry start': May, 'Cancel task': May }),
  'lost migrations': flag({ lostMigrations: {} }, { 'Clear the notice': May }),
  'gh check': flag({ ghCheck: true }, { 'Check again': May }),
  'refused CI jobs': flag({ refusedJobsOwner: 'x' }, { 'Try Now': May }),
  'CI run again': flag({ ciRerun: {} }, { Retry: May }),
  'red base': flag({ baseRed: {} }, { 'File Fix Task': May }),
  'stray branches': flag({ strayBranches: [] }, { 'Delete Them': May, Keep: May }),
  'ended prerequisite': flag(
    { endedPrerequisite: {} },
    {
      [CauseChoice.RetryDependency]: May,
      [CauseChoice.DropDependency]: May,
      [CauseChoice.CancelWaiting]: May,
    },
  ),
  'gate crash': flag(
    { [GATE_CRASH_CARD]: true },
    { [GateCrashAnswer.RunGateAgain]: May, [GateCrashAnswer.KeepWaiting]: May },
  ),
  stall: flag(
    { stallCard: {} },
    {
      'Cancel Run': May,
      'Retry Dependency': May,
      'Drop Dependency': May,
      'Cancel Waiting Tasks': May,
      'Cancel Blocking Run': May,
      'Abandon Batch': May,
      'Keep Waiting': May,
    },
  ),
  deadlock: flag({ deadlock: {} }, { 'Alpha Waits': May, 'Cancel Beta': May }),
  'repeat findings': flag(
    { [REPEAT_FINDINGS_DETAIL]: {} },
    { [RepeatFindingsChoice.FixThem]: May, [RepeatFindingsChoice.LeaveThem]: May },
  ),
  hazards: flag({ hazardRemovals: [] }, { 'Remove them': Yours, 'Keep them': May }),
  icebox: flag({ iceboxRetire: [] }, { 'Remove Them': May, 'Keep Them': May }),
  'sign-in setup': flag(
    { [SIGN_IN_OFFER]: 'prj_x' },
    { [SignInSetupChoice.SetUp]: May, [SignInSetupChoice.NotNow]: May },
  ),
  'Linear reporter': flag({ linearReporter: {} }, { Retry: May, Dismiss: May }),
  'self-update': flag({ selfUpdateCard: true }, { 'Try Again': May }),
  'chat work': flag({ chatWork: 'cht_x' }, { 'Your Checkout': May, 'A New Branch': May }),
  'pass folder': flag({ passCard: 'folder' }, { 'Switch to feat/x': May }),
  'pass turn': flag({ passTurnId: 'ptn_x' }, { retry_turn: May }),
  'pass move': flag({ kind: 'pass_move' }, { Move: May }),
  'pass retarget': flag({ kind: 'pass_retarget' }, { Retarget: May }),
  'pass copy': flag(
    { kind: 'pass_move_to_copy' },
    { 'Move to a Separate Copy': May, 'Not Now': May },
  ),
  'tasks parked off the base': flag({ runs: [] }, { 'Keep Waiting': May }),
  // Dismissing a card that offers nothing applies nothing; the standing-approvals card is the builder's.
  'card with nothing to choose': flag({}, { dismissed: May }),
  'standing approvals': flag({ [PRECEDENT_CARD_DETAIL]: 'prj_x' }, { dismissed: Yours }),
  // An offered choice, or a card, that no one ruled on.
  'a choice no one ruled on': flag({ batchCard: {} }, { 'Publish it': Yours }),
  'a card no one ruled on': flag({ brandCard: {} }, { 'Do it': Yours, Dismiss: Yours }),
};
/** A card with nothing to choose stores no options: any answer dismisses it. */
const NO_OPTIONS: ReadonlySet<string> = new Set([
  'playbook report',
  'card with nothing to choose',
  'standing approvals',
]);

describe('the table of what an agent may answer', () => {
  it('stores what an agent may answer and refuses the rest, whatever is handed over', () => {
    const acted: string[] = [];
    const act = (_: unknown, item: InboxItemDto): (() => void) => {
      acted.push(item.id);
      return () => undefined;
    };
    inbox = createInboxService({
      state,
      onParkedAnswer: () => undefined,
      onFlagAnswer: (item) => {
        acted.push(item.id);
      },
      onFlagAnswerInWrite: act,
      onCheckAnswer: act,
      onPlanAnswer: act,
      onAcceptanceAnswer: act,
      onWatchpointAnswer: act,
      onFeedbackAnswerInWrite: act,
    });
    const ws = seedWorkstream(base);
    const raise = (name: string, row: CardRow, choice: string): InboxItemDto =>
      state.write((ctx) => {
        const proposalId =
          row.kind === InboxKind.Proposal
            ? insertProposal(ctx, {
                projectId: ws.project.id,
                kind: ProposalKind.Note,
                title: name,
                body: '',
                sourceId: insertSource(ctx, SourceKind.Agent, {}),
              })
            : null;
        return insertInboxItem(ctx, {
          projectId: ws.project.id,
          kind: row.kind,
          title: row.title ?? `${name}: ${choice}`,
          body: name,
          options: NO_OPTIONS.has(name)
            ? []
            : Object.keys(row.answers).map((label) => ({ label, description: label })),
          recommendation: null,
          category: QuestionCategory.Access,
          urgency: Urgency.Normal,
          detail: { ...row.detail, ...(proposalId === null ? {} : { proposalId }) },
          foldKey: null,
          targets: [{ workstreamId: ws.workstream.id, sessionId: null }],
        });
      });
    const outcomeOf = (name: string, row: CardRow, choice: string): Outcome => {
      state.write((ctx) => setDelegation(ctx, null));
      const card = raise(name, row, choice);
      const answer = { choice, note: 'because' };
      const stored = () => getInboxItem(state.db, card.id);
      for (const kind of [null, ...Object.values(DelegableCard)]) {
        if (kind !== null) delegate([kind]);
        try {
          inbox.answer(card.id, answer, Answerer.Agent);
        } catch (error) {
          if (!(error instanceof InboxAnswerRefused)) throw error;
          expect(stored(), `${name}: ${choice}`).toMatchObject({ state: 'OPEN', answer: null });
          expect(acted, `${name}: ${choice}`).not.toContain(card.id);
          continue;
        }
        expect(stored().answer).toMatchObject({ choice, answerer: Answerer.Agent });
        const onBehalf = stored().answer?.onBehalfOf === Answerer.Builder;
        expect(onBehalf, `${name}: ${choice}`).toBe(kind !== null);
        return kind ?? May;
      }
      return Yours;
    };
    const actual = Object.entries(CARDS).map(([name, row]) => [
      name,
      Object.fromEntries(
        Object.keys(row.answers).map((choice) => [choice, outcomeOf(name, row, choice)]),
      ),
    ]);
    expect(Object.fromEntries(actual)).toEqual(
      Object.fromEntries(Object.entries(CARDS).map(([name, row]) => [name, row.answers])),
    );
  });

  it('counts by the same rule what agents answered for the builder in the last 30 days', () => {
    const ws = seedWorkstream(base);
    const answered = (choice: string, answerer: Answerer) => {
      const card = acceptanceCard(ws, false);
      inbox.answer(card.id, { choice, note: 'because' }, answerer);
    };
    delegate([DelegableCard.Acceptance, DelegableCard.ReadPermission]);
    answered(AcceptanceChoice.Accept, Answerer.Agent);
    now = new Date(now.getTime() + 31 * 24 * 60 * 60 * 1000);
    answered(AcceptanceChoice.Accept, Answerer.Agent);
    answered(AcceptanceChoice.Drop, Answerer.Agent);
    answered(AcceptanceChoice.SendBack, Answerer.Agent);
    answered(AcceptanceChoice.Accept, Answerer.Builder);
    const read = readCard(ws, 'Read', '/Users/me/notes');
    inbox.answer(read.id, { choice: PermissionChoice.AllowProject }, Answerer.Agent);
    expect(answeredByAgents(state.db, now.toISOString())).toEqual({
      ...NONE_ANSWERED_BY_AGENTS,
      [DelegableCard.Acceptance]: 2,
      [DelegableCard.ReadPermission]: 1,
    });
  });

  it('says a card no one ruled on is the builder’s, and what a typo of a choice should have been', () => {
    const ws = seedWorkstream(base);
    const raise = (detail: Record<string, Json>) =>
      state.write((ctx) =>
        insertInboxItem(ctx, {
          projectId: ws.project.id,
          kind: InboxKind.Flag,
          title: 'A card',
          body: '',
          options: [{ label: 'Retry', description: '' }],
          recommendation: null,
          category: QuestionCategory.Access,
          urgency: Urgency.Normal,
          detail,
          foldKey: null,
          targets: [],
        }),
      );
    expect(() =>
      inbox.answer(raise({ brandCard: {} }).id, { choice: 'Retry' }, Answerer.Agent),
    ).toThrow('Only you can answer this card');
    expect(() =>
      inbox.answer(raise({ batchCard: {} }).id, { choice: 'retry' }, Answerer.Agent),
    ).toThrow(/Choose one of: Retry/);
  });
});

describe('an agent answering for the builder', () => {
  it('is refused every builder-only answer while nothing is delegated, and may still deny', () => {
    const ws = seedWorkstream(base);
    const card = acceptanceCard(ws, false);
    expect(() => inbox.answer(card.id, { choice: AcceptanceChoice.Drop }, Answerer.Agent)).toThrow(
      /Only the builder.*Settings › Lane Permissions/,
    );
    for (const tool of ['Read', 'Grep']) {
      const read = readCard(ws, tool, `/Users/me/${tool}`);
      expect(() =>
        inbox.answer(read.id, { choice: PermissionChoice.AllowProject }, Answerer.Agent),
      ).toThrow(/Only the builder can allow a read/);
      inbox.answer(read.id, { choice: PermissionChoice.Deny }, Answerer.Agent);
      expect(getInboxItem(state.db, read.id).answer?.onBehalfOf).toBeUndefined();
    }
    expect(listPermissionRules(state.db, ws.project.id, null)).toEqual([]);
  });

  it("is applied and marked as the builder's on a delegated acceptance card, and nowhere else", () => {
    const ws = seedWorkstream(base);
    const other = seedWorkstream(base);
    delegate([DelegableCard.Acceptance], ws.project);
    const card = acceptanceCard(ws, false);
    inbox.answer(card.id, { choice: AcceptanceChoice.Accept }, Answerer.Agent);
    expect(getInboxItem(state.db, card.id).answer).toMatchObject({
      answerer: Answerer.Agent,
      onBehalfOf: Answerer.Builder,
    });
    expect([...acceptedCriteria(state.db, ws.workstream.id)]).toEqual(['it works']);
    const notices = pageActivity(state.db, { task: ws.task.id, pageSize: 50 }).rows;
    expect(notices.map((r) => r.key)).toContain(`delegated-answer:${card.id}`);

    const read = readCard(ws, 'Read', '/Users/me/notes');
    expect(() =>
      inbox.answer(read.id, { choice: PermissionChoice.AllowProject }, Answerer.Agent),
    ).toThrow(/Only the builder/);
    const elsewhere = acceptanceCard(other, false);
    expect(() =>
      inbox.answer(elsewhere.id, { choice: AcceptanceChoice.Accept }, Answerer.Agent),
    ).toThrow(/Only the builder/);
  });

  it('stores a delegated Read rule as the agent’s decision, and never opens a judged read', () => {
    const ws = seedWorkstream(base);
    delegate([DelegableCard.ReadPermission]);
    const read = readCard(ws, 'Read', '/Users/me/notes');
    inbox.answer(read.id, { choice: PermissionChoice.AllowProject }, Answerer.Agent);
    expect(
      listPermissionRules(state.db, ws.project.id, null).map((r) => [r.toolName, r.pattern]),
    ).toEqual([['Read', '/Users/me/notes']]);
    expect(listDecisions(state.db, { projectId: ws.project.id }).map((d) => d.decidedBy)).toEqual([
      Answerer.Agent,
    ]);
    const judged = readCard(ws, 'Read', '/Users/me/judged', { [ESCALATED_KEY]: true });
    expect(() =>
      inbox.answer(judged.id, { choice: PermissionChoice.AlwaysInProject }, Answerer.Agent),
    ).toThrow(/a judge, a limit or the checkout’s secret/);
  });

  it("proposes no standing rule from its note, while the builder's same note proposes one to accept", async () => {
    delegate(Object.values(DelegableCard));
    const note = 'Never infer it from current records.';
    const answerQuestion = async (answerer: Answerer) => {
      const ws = seedWorkstream(base);
      const { item, answer } = inbox.ask({
        projectId: ws.project.id,
        workstreamId: ws.workstream.id,
        sessionId: mintId('Session'),
        kind: InboxKind.Question,
        title: 'How should the report find its owner?',
        body: '',
        options: [{ label: 'Store it', description: '' }],
        recommendation: null,
        category: QuestionCategory.Engineering,
        urgency: Urgency.Normal,
        detail: null,
        signal: controller.signal,
      });
      inbox.answer(item.id, { choice: 'Store it', note }, answerer);
      // An agent's note is stored as an agent's, so nothing that reads it later takes it for the builder's.
      const answered = {
        choice: 'Store it',
        note: answerer === Answerer.Agent ? fromAgent(note) : note,
      };
      await expect(answer).resolves.toMatchObject(answered);
      const card = getInboxItem(state.db, item.id);
      expect(card).toMatchObject({ state: InboxState.Resolved, answer: { ...answered, answerer } });
      expect(card.answer?.onBehalfOf).toBeUndefined();
      expect(listDecisions(state.db, { projectId: ws.project.id })).toMatchObject([
        {
          choice: 'Store it',
          rationale: note,
          decidedBy: answerer === Answerer.Agent ? Answerer.Agent : BUILDER_HANDLE,
        },
      ]);
      return { projectId: ws.project.id, card };
    };
    const pending = (projectId: ProjectDto['id']) =>
      listProposals(state.db, { projectId, status: ProposalStatus.Pending });

    const agent = await answerQuestion(Answerer.Agent);
    expect(pending(agent.projectId)).toEqual([]);
    expect(listInbox(state.db, { projectId: agent.projectId })).toEqual([agent.card]);
    expect(agent.card.detail?.[CARD_PROPOSED_PRINCIPLES]).toBeUndefined();

    const builder = await answerQuestion(Answerer.Builder);
    const [proposal] = pending(builder.projectId);
    expect(proposal?.principle).toMatchObject({ statement: note, status: 'proposed' });
    expect(builder.card.detail?.[CARD_PROPOSED_PRINCIPLES]).toEqual([
      { proposalId: proposal?.id, principleId: proposal?.principle?.id },
    ]);
    const [principleCard, ...more] = listInbox(state.db, {
      projectId: builder.projectId,
      states: [InboxState.Open],
    });
    expect(more).toEqual([]);
    expect(principleCard?.title).toBe(`Keep this as a rule: ${note}?`);
    if (principleCard === undefined) throw new Error('no principle card');
    inbox.answer(principleCard.id, { choice: PrincipleVerdict.AcceptProject });
    expect(
      listProposals(state.db, {
        projectId: builder.projectId,
        status: ProposalStatus.Accepted,
      }).map((p) => p.principle?.status),
    ).toEqual(['confirmed']);
  });

  it('is refused again once the window ends', () => {
    const ws = seedWorkstream(base);
    delegate([DelegableCard.Acceptance], null, 1);
    now = new Date(now.getTime() + 60 * 60 * 1000 + 1);
    const card = acceptanceCard(ws, false);
    expect(() =>
      inbox.answer(card.id, { choice: AcceptanceChoice.Accept }, Answerer.Agent),
    ).toThrow(/Only the builder/);
  });
});
