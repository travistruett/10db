import {
  Answerer,
  builderOwnsOf,
  CARD_ANSWERED_FROM,
  ClaimKind,
  CARD_RESOLUTION,
  InboxKind,
  InboxState,
  KnowledgeItemKind,
  KnowledgeScope,
  mintId,
  QuestionCategory,
  RiskKindKey,
  SourceKind,
  TaskKindSource,
  Urgency,
  type DecisionId,
  type DecisionRecording,
  type InboxItemDto,
  type InboxOption,
  type ProjectDto,
} from '@10db/contracts';
import {
  acquireClaims,
  createTestStore,
  getInboxItem,
  getProject,
  insertKind,
  insertSource,
  listDecisions,
  listInbox,
  listTaskThread,
  patchProject,
  patchTask,
  supersedeDecision,
  tagRecords,
  updateInboxItem,
  withdrawDecision,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { seedWorkstream } from '../../test/fixtures';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { recordAnswerDecision } from '../knowledge';
import { answerFromRecord, type LaneQuestion } from './answered-from-record';
import { createInboxService, type InboxService } from './service';

let close: () => void;
let state: StateStore;
let inbox: InboxService;
let seeded: ReturnType<typeof seedWorkstream>;
let project: ProjectDto;

beforeEach(() => {
  const test = createTestStore();
  close = test.close;
  state = createStateStore(test.store, createEventBus());
  inbox = createInboxService({ state, onParkedAnswer: () => undefined });
  seeded = seedWorkstream(test.store);
  project = state.write((ctx) => patchProject(ctx, seeded.project.id, { answerFromRecords: true }));
});
afterEach(() => {
  close();
});

const options = (...labels: string[]): InboxOption[] =>
  labels.map((label) => ({ label, description: '' }));

const QUESTION = {
  category: QuestionCategory.Product,
  title: 'Which date format should the report use?',
  topic: 'reports',
  options: options('ISO', 'Local'),
};

/** Raises the question as a lane would and returns the open card. */
function raise(title: string = QUESTION.title): InboxItemDto {
  const { item, afterCommit } = state.write((ctx) =>
    inbox.raiseQuestion(ctx, {
      ...QUESTION,
      title,
      projectId: project.id,
      workstreamId: seeded.workstream.id,
      sessionId: mintId('Session'),
      kind: InboxKind.Question,
      body: '',
      recommendation: null,
      urgency: Urgency.Normal,
      detail: null,
      signal: new AbortController().signal,
    }),
  );
  afterCommit();
  return item;
}

function latestDecision(): DecisionId {
  const [newest] = listDecisions(state.db, { projectId: project.id, history: true });
  if (newest === undefined) throw new Error('no decision');
  return newest.id;
}

/** The question asked once and answered, which records the decision a repeat is answered from. */
function decide(
  how: {
    readonly choice?: string;
    readonly answerer?: Answerer;
    readonly record?: DecisionRecording;
    readonly title?: string;
  } = {},
): DecisionId {
  const card = raise(how.title);
  inbox.answer(
    card.id,
    {
      choice: how.choice ?? 'ISO',
      note: 'Sortable',
      ...(how.record === undefined ? {} : { record: how.record }),
    },
    how.answerer ?? Answerer.Builder,
  );
  return latestDecision();
}

function answeredInSlack(): void {
  const card = raise();
  state.write((ctx) => {
    const answered = updateInboxItem(ctx, card.id, {
      state: InboxState.Resolved,
      answer: { choice: 'ISO', answerer: Answerer.Stakeholder, via: 'slack' },
    });
    recordAnswerDecision(ctx, answered, { choice: 'ISO' }, getProject(ctx.tx, project.id), {
      handle: 'mark',
      permalink: 'https://example.slack.com/archives/C1/p1',
      with: [],
    });
  });
}

function withdraw(id: DecisionId): void {
  state.write((ctx) => {
    withdrawDecision(ctx, id, { by: 'builder', reason: 'Changed my mind' });
  });
}

function ask(changes: Partial<LaneQuestion> = {}) {
  return state.write((ctx) =>
    answerFromRecord(ctx, {
      ...QUESTION,
      projectId: project.id,
      taskId: seeded.task.id,
      workstreamId: seeded.workstream.id,
      sessionId: null,
      urgency: Urgency.Normal,
      context: [],
      oneWayDoor: false,
      prerequisite: false,
      ...changes,
    }),
  );
}

const area = (name: string): DecisionRecording => ({ scope: KnowledgeScope.Area, area: name });

describe("answering a lane's question from the builder's decision", () => {
  it.each<[string, () => Partial<LaneQuestion>]>([
    [
      'the same question again',
      () => {
        decide();
        return {};
      },
    ],
    [
      'a title that differs only in case, spacing and end punctuation',
      () => {
        decide();
        return { title: 'which date  format should the REPORT use' };
      },
    ],
    [
      "a decision for one of the task's areas",
      () => {
        decide({ record: area('api') });
        return {};
      },
    ],
    [
      'a question of 200 words',
      () => {
        const title = `${QUESTION.title} ${'readers '.repeat(192)}end.`;
        decide({ title });
        return { title };
      },
    ],
  ])('answers %s', (_name, arrange) => {
    const changes = arrange();
    const decisionId = latestDecision();

    const out = ask(changes);

    expect(out).toMatchObject({ answer: 'ISO', assumed: false });
    if (out === null) throw new Error('not answered');
    expect(out.note).toContain(decisionId);
    expect(out.note).toContain('«Sortable»');
    const card = getInboxItem(state.db, out.inboxId);
    expect(card.state).toBe(InboxState.Resolved);
    expect(card.title).toMatch(/^reports: which date format should the report use\??$/i);
    expect(card.body).toBe(changes.title ?? QUESTION.title);
    expect(card.answer).toEqual({ choice: 'ISO', answerer: Answerer.Rule });
    expect(builderOwnsOf(card)).toBeNull();
    expect(card.detail?.[CARD_ANSWERED_FROM]).toEqual({ decisionId });
    expect(card.detail?.[CARD_RESOLUTION]).toMatchObject({
      by: '10db',
      reason: expect.stringContaining(decisionId) as string,
    });
    expect(listInbox(state.db, { states: [InboxState.Open] })).toEqual([]);
    expect(listDecisions(state.db, { projectId: project.id, history: true })).toHaveLength(1);
    expect(JSON.stringify(listTaskThread(state.db, seeded.task.id))).toContain(decisionId);
  });

  it.each<[string, () => Partial<LaneQuestion>]>([
    [
      'with the setting off',
      () => {
        decide();
        state.write((ctx) => patchProject(ctx, project.id, { answerFromRecords: false }));
        return {};
      },
    ],
    [
      'offering other options',
      () => {
        decide();
        return { options: options('ISO', 'Local', 'Both') };
      },
    ],
    [
      'about another topic',
      () => {
        decide();
        return { topic: 'invoices' };
      },
    ],
    [
      'in another category',
      () => {
        decide();
        return { category: QuestionCategory.Design };
      },
    ],
    [
      'whose decision is for an area the task lacks',
      () => {
        decide({ record: area('ui') });
        return {};
      },
    ],
    ...Object.values(RiskKindKey).map((key): [string, () => Partial<LaneQuestion>] => [
      `on a task of the ${key} kind`,
      () => {
        decide();
        state.write((ctx) => {
          insertKind(ctx, { key, label: key, description: 'risky' });
          patchTask(ctx, seeded.task.id, { kinds: [{ key, source: TaskKindSource.Builder }] });
        });
        return {};
      },
    ]),
    [
      'on a task whose area implies a risk kind it was not sized with',
      () => {
        decide();
        state.write((ctx) =>
          insertKind(ctx, {
            key: RiskKindKey.Dependency,
            label: 'Dependency',
            description: 'packages',
            impliedBy: ['api'],
          }),
        );
        return {};
      },
    ],
    [
      'from a run that claimed a hazard implying a risk kind after it started',
      () => {
        decide();
        state.write((ctx) => {
          insertKind(ctx, {
            key: RiskKindKey.Migration,
            label: 'Migration',
            description: 'data',
            impliedBy: ['migrations'],
          });
          acquireClaims(ctx, {
            projectId: project.id,
            workstreamId: seeded.workstream.id,
            requests: [{ kind: ClaimKind.Hazard, name: 'migrations' }],
            leaseExpiresAt: '2999-01-01T00:00:00.000Z',
          });
        });
        return {};
      },
    ],
    [
      'that mentions a dependency',
      () => {
        decide();
        return { context: ['This adds a dependency.'] };
      },
    ],
    ...[
      'Should a login stay signed in for 30 days?',
      'Keep the session cookie for a month?',
      'Rotate the API key monthly?',
      'Delete accounts inactive for a year?',
      'Keep old records after export?',
      'Pull in a third-party SDK for charts?',
      'Add lodash, or write it ourselves?',
      'Use an open source chart framework?',
      'Should the new column default to null?',
      'Let admins see every role?',
      'Sign requests with a JWT?',
    ].map((title): [string, () => Partial<LaneQuestion>] => [
      `that reads as sign-in, stored data or a dependency: ${title}`,
      () => {
        decide({ title });
        return { title };
      },
    ]),
    [
      'behind a one-way door',
      () => {
        decide();
        return { oneWayDoor: true };
      },
    ],
    [
      'naming a prerequisite',
      () => {
        decide();
        return { prerequisite: true };
      },
    ],
    [
      'whose decision was withdrawn',
      () => {
        withdraw(decide());
        return {};
      },
    ],
    [
      'whose decision was superseded',
      () => {
        const old = decide();
        state.write((ctx) =>
          supersedeDecision(ctx, old, {
            projectId: project.id,
            question: QUESTION.title,
            choice: 'Local',
            rationale: 'Readers are local',
            decidedBy: 'builder',
            scope: KnowledgeScope.Project,
            area: null,
            sourceId: insertSource(ctx, SourceKind.Builder, {}),
          }),
        );
        return {};
      },
    ],
    [
      'whose latest answer was withdrawn, though an older one stands',
      () => {
        decide();
        withdraw(decide({ choice: 'Local' }));
        return {};
      },
    ],
    [
      'whose decision names only some folders',
      () => {
        const id = decide();
        const tags = { parts: ['apps/desktop'], kinds: [], stages: [] };
        state.write((ctx) =>
          tagRecords(ctx, project.id, {
            records: [{ kind: KnowledgeItemKind.Decision, id, tags }],
            suggested: { sure: 0, kept: 0 },
          }),
        );
        return {};
      },
    ],
    [
      'that only an agent answered',
      () => {
        decide({ answerer: Answerer.Agent });
        return {};
      },
    ],
    [
      'that was answered in Slack',
      () => {
        answeredInSlack();
        return {};
      },
    ],
  ])('leaves a question %s for the builder', (_name, arrange) => {
    const changes = arrange();
    const before = listInbox(state.db).length;

    expect(ask(changes)).toBeNull();
    expect(listInbox(state.db)).toHaveLength(before);
  });
});
