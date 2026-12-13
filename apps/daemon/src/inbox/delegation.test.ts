import {
  AcceptanceChoice,
  Answerer,
  CARD_PROPOSED_PRINCIPLES,
  DelegableCard,
  InboxKind,
  InboxState,
  mintId,
  PermissionChoice,
  PrincipleVerdict,
  ProposalStatus,
  QuestionCategory,
  Urgency,
  type AcceptanceCriterionResult,
  type AcceptanceDetail,
  type DelegationHours,
  type InboxItemDto,
  type InboxOption,
  type ProjectDto,
} from '@10db/contracts';
import {
  createTestStore,
  getInboxItem,
  insertInboxItem,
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
import { delegableKindOf, delegationCovers, readDelegation, setDelegation } from './delegation';
import { GRANT_CALL_DETAIL, LIMIT_DETAIL } from './limit-card';
import { createInboxService, type InboxService } from './service';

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
  it('names a plain read card, acceptance and Try it, and nothing judged, secret or else', () => {
    const ws = seedWorkstream(base);
    expect(delegableKindOf(acceptanceCard(ws, false))).toBe(DelegableCard.Acceptance);
    expect(delegableKindOf(acceptanceCard(seedWorkstream(base), true))).toBe(DelegableCard.TryIt);
    expect(delegableKindOf(readCard(ws, 'Read', '/Users/me/notes'))).toBe(
      DelegableCard.ReadPermission,
    );
    expect(delegableKindOf(readCard(ws, 'Grep', '/Users/me/src'))).toBe(
      DelegableCard.ReadPermission,
    );
    for (const key of [ESCALATED_KEY, LIMIT_DETAIL, GRANT_CALL_DETAIL, SECRET_READ_KEY])
      expect(delegableKindOf(readCard(ws, 'Read', `/Users/me/${key}`, { [key]: true })), key).toBe(
        null,
      );
    // A session with no sandbox names the call, not a path: Allow for project would answer every later read.
    expect(delegableKindOf(readCard(ws, 'Read', '{"file_path":"notes"}'))).toBe(null);
    expect(delegableKindOf(readCard(ws, 'Bash', 'ls /Users/me'))).toBe(null);
    expect(delegableKindOf(askCard(ws, 'question', 'Which one?', 'Say which.', {}))).toBe(null);
  });

  it('covers its kinds in its project or every project, until its window ends', () => {
    const ws = seedWorkstream(base);
    const other = seedWorkstream(base);
    const card = acceptanceCard(ws, false);
    const read = () => readDelegation(state.db, now.toISOString());
    delegate([DelegableCard.Acceptance], ws.project);
    expect(delegationCovers(read(), card)).toBe(true);
    expect(delegationCovers(read(), acceptanceCard(other, false))).toBe(false);
    expect(delegationCovers(read(), readCard(ws, 'Read', '/Users/me/notes'))).toBe(false);
    delegate([DelegableCard.Acceptance], null, 1);
    expect(delegationCovers(read(), acceptanceCard(other, false))).toBe(true);
    now = new Date(now.getTime() + 60 * 60 * 1000);
    expect(read()).toBe(null);
    state.write((ctx) => setDelegation(ctx, null));
    expect(read()).toBe(null);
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
    const answered = { choice: 'Store it', note };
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
      inbox.answer(item.id, answered, answerer);
      await expect(answer).resolves.toMatchObject(answered);
      const card = getInboxItem(state.db, item.id);
      expect(card).toMatchObject({ state: InboxState.Resolved, answer: { ...answered, answerer } });
      expect(card.answer?.onBehalfOf).toBeUndefined();
      expect(listDecisions(state.db, { projectId: ws.project.id })).toMatchObject([
        { choice: 'Store it', rationale: note },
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
    expect(principleCard?.title).toBe(`Make this a principle? ${note}`);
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
