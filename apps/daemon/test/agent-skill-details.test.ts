import type { ProjectDto } from '@10db/contracts';
import {
  AcceptanceChoice,
  DelegableCard,
  Effort,
  InboxItemDto,
  InboxKind,
  InboxState,
  mintId,
  QuestionCategory,
  TaskDto,
  Urgency,
  WorkstreamState,
  type TaskId,
} from '@10db/contracts';
import {
  insertInboxItem,
  insertWorkstream,
  transitionWorkstream,
  updateInboxItem,
  type NewInboxItem,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { RunningDaemon } from '../src/daemon';
import { OutOfMovesChoice, outOfMovesFields, OutOfMovesKind } from '../src/inbox';
import { setDelegation } from '../src/inbox/delegation';
import type { apiClient } from './api-client';
import { createSkillFixture, type SkillFixture } from './agent-skill-daemon';

// Stands for whatever a card's detail holds that the skill has no business printing.
const UNNAMED_DETAIL = 'SENTINEL-CARD-DETAIL';

let skill: SkillFixture;
let daemon: RunningDaemon;
let api: ReturnType<typeof apiClient>;

beforeEach(async () => {
  skill = createSkillFixture('details');
  ({ daemon, api } = await skill.start());
});
afterEach(() => skill.close());

const cli = (...args: string[]) => skill.cli(args);

async function json(...args: string[]): Promise<unknown> {
  const ran = await cli(...args);
  expect(ran.stderr).toBe('');
  expect(ran.stdout).not.toContain(UNNAMED_DETAIL);
  return JSON.parse(ran.stdout);
}

async function refused(...args: string[]): Promise<string> {
  const ran = await cli(...args);
  expect(ran.code).toBe(1);
  expect(ran.stdout).toBe('');
  return ran.stderr;
}

function createTask(project: ProjectDto, extra: Record<string, unknown>) {
  return api.post(`/projects/${project.id}/tasks`, TaskDto, {
    why: 'It matters to the builder.',
    acceptanceCriteria: ['It holds'],
    areas: ['src'],
    ...extra,
  });
}

function raise(project: ProjectDto, card: Partial<NewInboxItem> & { title: string }) {
  return daemon.state.write((ctx) =>
    insertInboxItem(ctx, {
      projectId: project.id,
      kind: InboxKind.Question,
      body: '',
      options: [],
      recommendation: null,
      category: QuestionCategory.Product,
      urgency: Urgency.Normal,
      detail: null,
      foldKey: null,
      targets: [],
      ...card,
    }),
  );
}

const Listed = z.object({ cards: z.array(z.object({ id: z.string() })) });

/** A run of the task that has ended. */
function endedRun(taskId: TaskId) {
  return daemon.state.write((ctx) => {
    const { id } = insertWorkstream(ctx, taskId, {
      first: { model: 'sonnet', effort: Effort.Medium },
    });
    transitionWorkstream(ctx, id, { to: WorkstreamState.Cancelled, fence: null });
    return id;
  });
}

describe('10db-task task and inbox detail, bundled, against the real daemon', () => {
  it('reads one task and one project’s cards whole, and nothing it was not asked for', async () => {
    const alpha = await skill.createProject('alpha');
    const beta = await skill.createProject('beta');
    const first = await createTask(alpha, { title: 'Alpha groundwork' });
    const external = {
      kind: 'linear',
      id: 'AMP-56',
      issueId: 'issue-56',
      url: 'https://linear.app/demo/issue/AMP-56',
    };
    const second = await createTask(alpha, {
      title: 'Alpha follow-through',
      description: 'Do it in this order.\nThen stop.',
      acceptanceCriteria: ['First holds', 'Second holds'],
      dependsOn: [first.id],
      external,
    });
    await createTask(beta, { title: 'Beta only' });

    expect(await json('task', second.id)).toEqual({
      id: second.id,
      projectId: alpha.id,
      status: second.status,
      boardStatus: second.boardStatus,
      parked: false,
      title: 'Alpha follow-through',
      why: 'It matters to the builder.',
      description: 'Do it in this order.\nThen stop.',
      acceptanceCriteria: ['First holds', 'Second holds'],
      areas: ['src'],
      dependsOn: [first.id],
      external,
    });
    expect(await refused('task', mintId('Task'))).toMatch(/^No task tsk_/);
    expect(await refused('task', 'nope')).toContain("nope isn't a task id");
    expect(await refused('task')).toContain('usage: task <taskId>');

    const title = `${'Which way should the importer treat a duplicate row? '.repeat(3)}End.`;
    const body = `${'The long story of the duplicate rows. '.repeat(40)}The last word.`;
    const options = [
      { label: 'Keep the first', description: 'Later rows are dropped.', undo: 'no' as const },
      { label: 'Keep the last', description: 'Earlier rows are replaced.', needsNote: true },
    ];
    const question = raise(alpha, {
      title,
      body,
      options,
      recommendation: 'Keep the first',
      detail: { recommendationReason: 'It loses nothing.', toolInput: UNNAMED_DETAIL },
    });
    const selfClosing = raise(alpha, {
      kind: InboxKind.Flag,
      title: 'The disk is full',
      detail: { closesItself: true },
    });
    const flag = raise(alpha, { kind: InboxKind.Flag, title: 'A run was skipped' });
    const proof = raise(alpha, {
      kind: InboxKind.Acceptance,
      title: 'No proof for a criterion',
      options: [{ label: AcceptanceChoice.Accept, description: 'Count it as met.' }],
    });
    const other = raise(beta, { title: 'Beta’s own question' });

    const card = {
      id: question.id,
      projectId: alpha.id,
      kind: InboxKind.Question,
      state: 'OPEN',
      category: 'product',
      urgency: 'normal',
      title,
      body,
      recommendation: 'Keep the first',
      recommendationReason: 'It loses nothing.',
      brief: null,
      options,
      closesItself: false,
      dismissible: false,
      workstreamIds: [],
      outOfMoves: null,
    };
    const ofAlpha = { id: alpha.id, name: 'alpha' };
    expect(await json('inbox', question.id)).toEqual({ project: ofAlpha, card });
    expect(await json('inbox-item', question.id)).toEqual({ project: ofAlpha, card });
    expect(await json('inbox', selfClosing.id)).toMatchObject({
      card: { closesItself: true, dismissible: false },
    });
    expect(await json('inbox', flag.id)).toMatchObject({
      card: { closesItself: false, dismissible: true },
    });
    expect(await json('inbox', other.id)).toMatchObject({ project: { id: beta.id } });

    const listed = await json('inbox', '--project', 'alpha');
    expect(listed).toMatchObject({ project: ofAlpha });
    expect(
      Listed.parse(listed)
        .cards.map((c) => c.id)
        .sort(),
    ).toEqual([question.id, selfClosing.id, flag.id, proof.id].sort());
    expect(Listed.parse(await json('inbox', '--project', beta.id)).cards).toEqual([
      expect.objectContaining({ id: other.id }),
    ]);
    expect(await refused('inbox', '--project', 'gamma')).toContain('No project gamma');
    expect(await refused('inbox', mintId('InboxItem'))).toMatch(/^No Inbox card inb_/);
    expect(await refused('inbox', 'nope')).toContain("nope isn't an Inbox card id");

    // The short list keeps its four tab-separated columns.
    const short = await cli('inbox');
    const lines = short.stdout.split('\n');
    expect(lines).toContain(
      [question.id, 'question', title.slice(0, 120), 'Keep the first | Keep the last'].join('\t'),
    );
    expect(lines).toContain(
      [selfClosing.id, 'flag', 'The disk is full', '(closes itself)'].join('\t'),
    );
    expect(lines).toContain([flag.id, 'flag', 'A run was skipped', '(dismiss)'].join('\t'));

    // Reading a card gives no authority over it: the daemon still keeps this answer for the builder.
    expect(await refused('answer', proof.id, AcceptanceChoice.Accept)).toContain(
      'Only the builder',
    );
    expect((await cli('answer', question.id, 'Keep the first')).code).toBe(0);
    const closed = z
      .object({ card: z.object({ id: z.string(), state: z.string() }) })
      .parse(await json('inbox', question.id));
    expect(closed.card.id).toBe(question.id);
    expect(closed.card.state).not.toBe('OPEN');
    expect(
      Listed.parse(await json('inbox', '--project', 'alpha')).cards.map((c) => c.id),
    ).not.toContain(question.id);
  });

  it('says what an out-of-moves card stopped on, and when only the builder answers it', async () => {
    const alpha = await skill.createProject('alpha');
    const task = await createTask(alpha, { title: 'Alpha importer' });
    const run = endedRun(task.id);
    // The card an earlier 10db raised for checks on merged work, as it stored it.
    const proof = raise(alpha, {
      kind: InboxKind.Flag,
      title: "1 check on merged work isn't met. Fix it?",
      options: Object.values(OutOfMovesChoice).map((label) => ({ label, description: label })),
      detail: { outOfMoves: { kind: 'unproven', more: 1, batchId: null, workstreamId: run } },
    });

    // Each kind as the daemon's own producer stores it, with more beside and inside it than may be printed.
    const raised = Object.values(OutOfMovesKind).filter((kind) => kind !== OutOfMovesKind.Unproven);
    const produced = raised.map((kind) => {
      const { options, detail } = outOfMovesFields({
        kind,
        more: 3,
        batchId: null,
        workstreamId: run,
      });
      const stored = z.record(z.string(), z.json()).parse(detail['outOfMoves']);
      const card = raise(alpha, {
        kind: InboxKind.Flag,
        title: `Stopped: ${kind}`,
        options,
        detail: {
          outOfMoves: { ...stored, outside: true, command: UNNAMED_DETAIL },
          logPath: UNNAMED_DETAIL,
        },
      });
      const offersMore = options.some((option) => option.label === OutOfMovesChoice.More);
      return { kind, id: card.id, nextAllowance: offersMore ? 3 : null };
    });
    // The same words without the detail, and detail that is not the producer's, say nothing.
    const stored = z.record(z.string(), z.json()).parse(proof.detail?.['outOfMoves']);
    const silent = [
      { kind: InboxKind.Flag, detail: null },
      { kind: InboxKind.Flag, detail: { outOfMoves: { ...stored, more: 0 } } },
      { kind: InboxKind.Flag, detail: { outOfMoves: { ...stored, kind: UNNAMED_DETAIL } } },
      { kind: InboxKind.Flag, detail: { outOfMoves: { kind: 'unproven' } } },
      { kind: InboxKind.Question, detail: { outOfMoves: stored } },
    ].map(
      (card) => raise(alpha, { ...card, title: proof.title, body: proof.body, options: [] }).id,
    );
    const before = await api.get('/inbox', z.array(InboxItemDto));

    const unproven = {
      stopped: 'unproven',
      changeLanded: true,
      outstanding: 'proof',
      decider: 'builder',
      nextAllowance: 1,
    };
    for (const command of ['inbox', 'inbox-item'])
      expect(await json(command, proof.id)).toMatchObject({ card: { outOfMoves: unproven } });
    const listed = z
      .object({ cards: z.array(z.object({ id: z.string(), outOfMoves: z.unknown() })) })
      .parse(await json('inbox', '--project', 'alpha'));
    const summaryOf = new Map(listed.cards.map((card) => [card.id, card.outOfMoves]));
    expect(summaryOf.get(proof.id)).toEqual(unproven);
    for (const { kind, id, nextAllowance } of produced)
      expect(summaryOf.get(id)).toEqual({
        stopped: kind,
        changeLanded: null,
        outstanding: null,
        decider: 'unknown',
        nextAllowance,
      });
    for (const id of silent) expect(summaryOf.get(id)).toBeNull();
    expect((await cli('inbox')).stdout.split('\n')).toContain(
      [
        proof.id,
        'flag',
        proof.title.slice(0, 120),
        'Spend More Attempts | Change the Task | Drop It',
      ].join('\t'),
    );
    expect(await api.get('/inbox', z.array(InboxItemDto))).toEqual(before);

    // What the summary says is the daemon's rule: no delegation lets an agent answer this card.
    daemon.state.write((ctx) =>
      setDelegation(ctx, { kinds: Object.values(DelegableCard), projectId: null, hours: null }),
    );
    expect(await refused('answer', proof.id, OutOfMovesChoice.More)).toContain(
      'Only the builder answers this card',
    );

    // Closed, it still says what had stopped, and claims nothing about who answers now.
    daemon.state.write((ctx) => {
      updateInboxItem(ctx, proof.id, { state: InboxState.Resolved });
    });
    expect(await json('inbox', proof.id)).toMatchObject({
      card: {
        outOfMoves: {
          stopped: 'unproven',
          changeLanded: true,
          outstanding: null,
          decider: 'unknown',
          nextAllowance: null,
        },
      },
    });
  });
});
