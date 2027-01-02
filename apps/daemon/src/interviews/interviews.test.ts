import {
  Answerer,
  BasisKind,
  InterviewRecordType,
  InterviewState,
  KnowledgeItemKind,
  KnowledgeScope,
  KnowledgeState,
  mintId,
  NO_TAGS,
  PrincipleKind,
  type InterviewEvidence,
  type InterviewQuestion,
  type InterviewSave,
} from '@10db/contracts';
import {
  changeInterview,
  createTestStore,
  getInterview,
  getPrinciple,
  insertInterview,
  searchDecisions,
  searchPrinciples,
  seedProject,
} from '@10db/db';
import { expect, it } from 'vitest';
import { createEventBus, createStateStore } from '../events';
import { createPrinciple } from '../knowledge';
import { silentLogger } from '../log';
import { readQuestions } from './ask-question';
import { readDrafts } from './draft-question';
import { readOffers } from './find-question';
import { createInterviews } from './service';

const evidence = (
  kind: InterviewEvidence['kind'],
  text: string,
  record: InterviewEvidence['record'] = null,
): InterviewEvidence => ({ kind, text, record });

const rule = evidence(BasisKind.Said, 'Invoices are never deleted', {
  kind: KnowledgeItemKind.Principle,
  id: mintId('Principle'),
});
const asked = evidence(BasisKind.Asked, 'Who may void an invoice? Nobody answered.');

it('reads offers, questions and drafts out of a reply, and drops what rests on nothing', () => {
  const offer = (title: string, on: number[]) => ({
    title,
    reason: 'Why',
    parts: [],
    evidence: on,
  });
  const found = { projectName: 'p', docs: [], parts: [], earlier: [] };
  const offers = JSON.stringify([offer('Open', [1, 2]), offer('Settled', [1]), offer('None', [9])]);
  expect(
    readOffers(`Here they are [3]:\n\`\`\`json\n${offers}\n\`\`\``, {
      ...found,
      evidence: [rule, asked],
    })?.map((o) => o.title),
  ).toEqual(['Open']);
  expect(readOffers('I could not find any.', { ...found, evidence: [rule] })).toBeNull();

  const option = (label: string, type: string, replaces: number) => ({
    label,
    type,
    record: `${label} may void one`,
    replaces,
  });
  const questions = readQuestions(
    JSON.stringify([
      {
        ask: 'Who may void an invoice?',
        evidence: [2, 1],
        parts: [1, 7],
        kinds: ['ui', 'made-up'],
        options: [option('Admins', 'rule', 1), option('Anyone', 'decision', 1)],
      },
      { ask: 'What rests on nothing?', evidence: [] },
      { why: 'no question' },
    ]),
    {
      subject: { title: 'Invoices', reason: '', parts: [] },
      evidence: [rule, asked],
      docs: [],
      files: [],
      parts: [{ path: 'src/billing', name: 'Billing' }],
      kinds: [{ key: 'ui', label: 'UI' }],
      earlier: [],
    },
  );
  expect(questions).toHaveLength(1);
  // A decision can't take a rule's place, whatever number the model gave.
  expect(questions?.[0]?.options.map((o) => o.outcome?.replaces?.record ?? null)).toEqual([
    rule.record,
    null,
  ]);
  expect(questions?.[0]?.tags).toEqual({ parts: ['src/billing'], kinds: ['ui'], stages: [] });

  const answered = (questions ?? []).map((q): InterviewQuestion => ({
    ...q,
    answer: { kind: 'said', option: null, words: 'Only finance' },
  }));
  const draft = (n: number) => ({ n, type: 'rule', record: 'Only finance voids', replaces: null });
  expect(readDrafts(JSON.stringify([draft(1), draft(2)]), answered)).toMatchObject([
    { question: 0, outcome: { text: 'Only finance voids', replaces: null } },
  ]);
});

it('saves what the builder kept as tagged records search finds, in place of what they end, or saves none', () => {
  const { store, close } = createTestStore();
  try {
    const project = seedProject(store);
    const state = createStateStore(store, createEventBus());
    const unused = () => Promise.reject(new Error('no model is asked'));
    const interviews = createInterviews({
      state,
      log: silentLogger,
      reading: { findSubjects: unused, writeQuestions: unused, wordAnswers: unused },
    });
    const tags = { parts: ['src/billing'], kinds: [], stages: [] };
    const { old, id } = state.write((ctx) => {
      const principle = createPrinciple(
        ctx,
        project.id,
        {
          scope: KnowledgeScope.Project,
          statement: 'Anyone on the team may void an invoice',
          kind: PrincipleKind.Policy,
          rationale: 'It was so',
          tags: NO_TAGS,
        },
        Answerer.Builder,
      );
      const interview = insertInterview(ctx, project.id, InterviewState.Open, {
        title: 'Invoices',
        reason: '',
        parts: [],
        basis: [],
      });
      const question = (ask: string, words: string): InterviewQuestion => ({
        ask,
        why: '',
        basis: [asked],
        options: [],
        tags,
        answer: { kind: 'said', option: null, words },
        skips: 0,
      });
      changeInterview(ctx, interview.id, {
        questions: [
          question('Who may void an invoice?', 'Just finance, nobody else'),
          question('Which currency are refunds in?', 'The one they paid in'),
        ],
        drafts: [],
      });
      return { old: principle.id, id: interview.id };
    });
    const replaces = { kind: KnowledgeItemKind.Principle, id: old };
    const voiding: InterviewSave['records'][number] = {
      question: 0,
      type: InterviewRecordType.Rule,
      text: 'Only finance voids an invoice',
      tags,
      replaces,
    };
    const refunds: InterviewSave['records'][number] = {
      question: 1,
      type: InterviewRecordType.Decision,
      text: 'The currency the customer paid in',
      tags,
      replaces: null,
    };
    const found = () => searchPrinciples(store.db, project.id, 'finance', 5);

    // The second record is refused, so the first isn't saved either.
    expect(() =>
      interviews.saveInterview(id, { records: [voiding, { ...refunds, replaces }] }),
    ).toThrow('a decision can only replace a decision');
    expect(found()).toEqual([]);
    expect(getInterview(store.db, id).state).toBe(InterviewState.Open);

    interviews.saveInterview(id, { records: [voiding, refunds] });
    expect(found()).toMatchObject([
      {
        statement: 'Only finance voids an invoice',
        tags,
        sourceQuote: 'Just finance, nobody else',
      },
    ]);
    expect(searchDecisions(store.db, project.id, 'refunds currency', 5)).toMatchObject([
      { choice: 'The currency the customer paid in', tags },
    ]);
    expect(getPrinciple(store.db, old).state).toBe(KnowledgeState.Superseded);
    expect(getInterview(store.db, id)).toMatchObject({ state: InterviewState.Done, saved: 2 });
  } finally {
    close();
  }
});
