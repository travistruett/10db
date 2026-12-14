import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { buildAgentSkill } from '@10db/agent-skill';
import {
  AcceptanceChoice,
  BatchState,
  DelegableCard,
  Effort,
  InboxItemDto,
  InboxKind,
  InboxState,
  LIST_SETTLED_WINDOW,
  mintId,
  ProjectDto,
  QuestionCategory,
  TaskDto,
  TaskStatus,
  Urgency,
  WorkstreamState,
  type TaskId,
} from '@10db/contracts';
import {
  insertBatch,
  insertInboxItem,
  insertWorkstream,
  setTaskStatus,
  transitionBatch,
  transitionWorkstream,
  updateInboxItem,
  type NewInboxItem,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { raiseUnprovenOutOfMoves } from '../src/acceptance/unproven-card';
import type { RunningDaemon } from '../src/daemon';
import {
  OutOfMovesChoice,
  outOfMovesFields,
  OutOfMovesKind,
  settleAgentOsCard,
} from '../src/inbox';
import { setDelegation } from '../src/inbox/delegation';
import { FakeAdapter } from '../src/sessions';
import { apiClient } from './api-client';
import { startDaemonWithProfiles } from './daemon-with-profiles';
import { createTempRepo, tempDir, type TempDir } from './fixtures';

// Stands for whatever a card's detail holds that the skill has no business printing.
const UNNAMED_DETAIL = 'SENTINEL-CARD-DETAIL';

let home: TempDir;
let shipped: TempDir;
let repos: TempDir[];
let daemon: RunningDaemon;
let api: ReturnType<typeof apiClient>;

beforeEach(async () => {
  home = tempDir('details home');
  shipped = tempDir('details skill');
  repos = [];
  await buildAgentSkill(shipped.path);
  daemon = await startDaemonWithProfiles({
    sandbox: null,
    // Where the CLI looks for daemon.json and its token under that HOME.
    dataDir: join(home.path, 'Library', 'Application Support', '10db'),
    port: 0,
    adapter: new FakeAdapter({}),
    logLevel: 'warn',
    caffeinate: () => null,
    watch: false,
    builderHome: home.path,
    agentSkill: { kind: 'not_installable', reason: 'other_data_dir', shippedDir: shipped.path },
  });
  api = apiClient(daemon.url, daemon.token);
});
afterEach(async () => {
  await daemon.stop();
  for (const dir of [home, shipped, ...repos]) dir.cleanup();
});

/** The bundled CLI in a process of its own; never synchronous, which would stop the daemon here. */
async function cli(...args: string[]) {
  try {
    const { stdout, stderr } = await promisify(execFile)(
      process.execPath,
      [join(shipped.path, 'tendb.mjs'), ...args],
      { cwd: home.path, env: { HOME: home.path, PATH: process.env['PATH'] } },
    );
    return { code: 0, stdout, stderr };
  } catch (e) {
    return z.object({ code: z.number(), stdout: z.string(), stderr: z.string() }).parse(e);
  }
}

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

async function createProject(name: string): Promise<ProjectDto> {
  const repo = createTempRepo();
  repos.push(repo);
  return api.post('/projects', ProjectDto, {
    name,
    repoPath: realpathSync(repo.path),
    gateCommand: 'make gate',
    workspaceMode: 'shared',
    areas: [{ name: 'src', globs: ['src/**'] }],
  });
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

const linear = (key: string, issue = key) => ({
  kind: 'linear',
  id: key,
  issueId: `issue-uuid-${issue}`,
  url: `https://linear.app/demo/issue/${key}`,
});

/** A run of the task that has ended, so the task can be read as finished with a latest run. */
function endedRun(taskId: TaskId) {
  return daemon.state.write((ctx) => {
    const { id } = insertWorkstream(ctx, taskId, {
      first: { model: 'sonnet', effort: Effort.Medium },
    });
    transitionWorkstream(ctx, id, { to: WorkstreamState.Cancelled, fence: null });
    return id;
  });
}

const finish = (taskId: TaskId) => {
  daemon.state.write((ctx) => {
    setTaskStatus(ctx, taskId, TaskStatus.Done);
  });
};

describe('10db-task task and inbox detail, bundled, against the real daemon', () => {
  it('reads one task and one project’s cards whole, and nothing it was not asked for', async () => {
    const alpha = await createProject('alpha');
    const beta = await createProject('beta');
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
      principleDifferences: null,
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
    const alpha = await createProject('alpha');
    const task = await createTask(alpha, { title: 'Alpha importer' });
    const run = endedRun(task.id);
    daemon.state.write((ctx) => {
      raiseUnprovenOutOfMoves(ctx, {
        workstreamId: run,
        projectId: alpha.id,
        taskTitle: task.title,
        results: [{ criterion: 'Imports twice without a copy', verdict: 'unclear', note: '' }],
        attempts: 1,
        why: 'fix_cancelled',
      });
    });
    const [proof] = await api.get('/inbox?state=OPEN', z.array(InboxItemDto));
    if (!proof) throw new Error('the producer raised no card');
    expect(proof.title).toContain('was cancelled');

    // Each kind as the daemon's own producer stores it, with more beside and inside it than may be printed.
    const produced = Object.values(OutOfMovesKind).map((kind) => {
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
      expect(summaryOf.get(id)).toEqual(
        kind === OutOfMovesKind.Unproven
          ? { ...unproven, nextAllowance }
          : {
              stopped: kind,
              changeLanded: null,
              outstanding: null,
              decider: 'unknown',
              nextAllowance,
            },
      );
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

  it('says which principle actions the app holds, and invents none for any other card', async () => {
    const alpha = await createProject('alpha');
    const long = 'Always say why. '.repeat(40);
    const rows = [
      { topicKey: 'demo.add', title: 'Add', statement: 'Name the path.', recorded: null },
      { topicKey: 'demo.change', title: 'Change', statement: 'Test first.', recorded: 'Test.' },
      { topicKey: 'demo.long', title: 'Long', statement: long, recorded: null },
    ];
    daemon.state.write((ctx) => {
      settleAgentOsCard(ctx, home.path, rows);
    });
    const [open] = await api.get('/inbox?state=OPEN', z.array(InboxItemDto));
    if (!open) throw new Error('the producer raised no card');
    const stored = z.record(z.string(), z.json()).parse(open.detail);
    const tooLong = raise(alpha, {
      kind: InboxKind.Flag,
      title: 'Only words that are too long',
      detail: { agentOs: { rows: [{ ...rows[2], logPath: UNNAMED_DETAIL }] } },
    });
    // Detail that is not the producer's, on any kind of card, says nothing.
    const silent = [
      { kind: InboxKind.Flag, detail: null },
      { kind: InboxKind.Flag, detail: { agentOs: { rows: [] } } },
      { kind: InboxKind.Flag, detail: { agentOs: { rows: [{ topicKey: 'demo.add' }] } } },
      { kind: InboxKind.Flag, detail: { agentOs: UNNAMED_DETAIL } },
      { kind: InboxKind.Question, detail: stored },
    ].map((card) => raise(alpha, { ...card, title: 'Something else' }).id);
    const before = await api.get('/inbox', z.array(InboxItemDto));

    const differences = [
      { topicKey: 'demo.add', recordMissing: true, appAction: 'Add', cannotApply: null },
      { topicKey: 'demo.change', recordMissing: false, appAction: 'Supersede', cannotApply: null },
      { topicKey: 'demo.long', recordMissing: true, appAction: null, cannotApply: 'text_too_long' },
    ];
    for (const command of ['inbox', 'inbox-item'])
      expect(await json(command, open.id)).toMatchObject({
        card: { options: [], dismissible: true, principleDifferences: differences },
      });
    const listed = z
      .object({ cards: z.array(z.object({ id: z.string(), principleDifferences: z.unknown() })) })
      .parse(await json('inbox', '--project', 'alpha'));
    const summaryOf = new Map(listed.cards.map((card) => [card.id, card.principleDifferences]));
    expect(summaryOf.get(open.id)).toEqual(differences);
    for (const id of silent) expect(summaryOf.get(id)).toBeNull();

    const lines = (await cli('inbox')).stdout.split('\n');
    expect(lines).toContain(
      [open.id, 'flag', open.title, '(dismiss) (principle actions in the app)'].join('\t'),
    );
    expect(lines).toContain(
      [
        tooLong.id,
        'flag',
        'Only words that are too long',
        '(dismiss) (principles too long to apply)',
      ].join('\t'),
    );
    for (const id of silent)
      expect(lines.find((l) => l.startsWith(id))).toMatch(/\t\((dismiss|no choices)\)$/);
    expect(await api.get('/inbox', z.array(InboxItemDto))).toEqual(before);

    // A closed card keeps what differed, and recommends no action.
    daemon.state.write((ctx) => {
      updateInboxItem(ctx, open.id, { state: InboxState.Resolved });
    });
    const closed = differences.map((d) => ({ ...d, appAction: null, cannotApply: null }));
    expect(await json('inbox', open.id)).toMatchObject({
      card: { state: 'RESOLVED', dismissible: false, principleDifferences: closed },
    });
  });

  it('says why a task waits and names its latest run, in IDs, holds and states alone', async () => {
    const alpha = await createProject('alpha');
    const landed = await createTask(alpha, { title: `${UNNAMED_DETAIL} landed` });
    finish(landed.id);
    const unlanded = await createTask(alpha, { title: `${UNNAMED_DETAIL} unlanded` });
    daemon.state.write((ctx) => {
      const batch = insertBatch(ctx, { projectId: alpha.id, title: 'Open', baseBranch: 'main' });
      transitionBatch(ctx, batch.id, {
        to: BatchState.Open,
        patch: { branch: `tendb/${UNNAMED_DETAIL}` },
      });
      const run = insertWorkstream(ctx, unlanded.id, {
        first: { model: 'sonnet', effort: Effort.Medium },
        batchId: batch.id,
      });
      transitionWorkstream(ctx, run.id, { to: WorkstreamState.Cancelled, fence: null });
    });
    finish(unlanded.id);
    const unfinished = await createTask(alpha, { title: `${UNNAMED_DETAIL} unfinished` });
    // No Linear issue is linked to it, so `linked` can't find it.
    const waiting = await createTask(alpha, {
      title: `${UNNAMED_DETAIL} waiting`,
      description: UNNAMED_DETAIL,
      dependsOn: [landed.id, unlanded.id, unfinished.id],
    });
    const whole = await api.get(`/tasks/${waiting.id}`, TaskDto);

    const progress = {
      format: 1,
      taskId: waiting.id,
      projectId: alpha.id,
      workstreamId: null,
      status: 'open',
      boardStatus: whole.boardStatus,
      parked: false,
      dependsOn: whole.dependsOn,
      unmetDependencies: [
        { taskId: unlanded.id, hold: 'unlanded' },
        { taskId: unfinished.id, hold: 'unfinished' },
      ].sort((a, b) => a.taskId.localeCompare(b.taskId)),
    };
    expect([...whole.dependsOn].sort()).toEqual([landed.id, unlanded.id, unfinished.id].sort());
    expect(await json('task', waiting.id, '--progress')).toEqual(progress);
    // The task read without the flag is what it was.
    const plain: unknown = JSON.parse((await cli('task', waiting.id)).stdout);
    expect(plain).toHaveProperty('title', `${UNNAMED_DETAIL} waiting`);
    expect(plain).not.toHaveProperty('unmetDependencies');
    expect(plain).not.toHaveProperty('workstreamId');

    // The latest run is named after it has ended, and leads to its history.
    endedRun(unfinished.id);
    const latest = endedRun(unfinished.id);
    const ended = z
      .object({ workstreamId: z.string() })
      .parse(await json('task', unfinished.id, '--progress'));
    expect(ended.workstreamId).toBe(latest);
    expect(JSON.parse((await cli('workstream', ended.workstreamId)).stdout)).toMatchObject({
      id: latest,
    });
    expect(await json('task', waiting.id, '--progress')).toMatchObject({
      unmetDependencies: expect.arrayContaining([
        { taskId: unfinished.id, hold: 'cancelled' },
      ]) as unknown,
    });

    const before = await api.get(`/projects/${alpha.id}/tasks?history=all`, z.unknown());
    expect(await refused('task', mintId('Task'), '--progress')).toMatch(/^No task tsk_/);
    for (const bad of ['nope', alpha.id])
      expect(await refused('task', bad, '--progress')).toContain(`${bad} isn't a task id`);
    for (const args of [
      ['--progress'],
      [waiting.id, '--all'],
      [waiting.id, '--progress', '--progress'],
      [waiting.id, unfinished.id],
    ])
      expect(await refused('task', ...args)).toContain(
        'usage: task <taskId> [--progress | --board]',
      );
    expect((await cli('help', 'task')).stdout).toContain(
      'usage: node tendb.mjs task <taskId> [--progress | --board]\neffect: read\n',
    );
    expect(await api.get(`/projects/${alpha.id}/tasks?history=all`, z.unknown())).toEqual(before);
  });

  it('finds each Linear key’s task in the named project, however long ago it finished', async () => {
    const alpha = await createProject('alpha');
    const beta = await createProject('beta');

    const done = await createTask(alpha, {
      title: 'Finished long ago',
      external: linear('AMP-56'),
    });
    const doneRun = endedRun(done.id);
    finish(done.id);
    // Enough newer finished tasks to push that one out of the list's recent history.
    for (let i = 0; i < LIST_SETTLED_WINDOW; i += 1)
      finish((await createTask(alpha, { title: `Later ${String(i)}` })).id);
    const recent = await api.get(
      `/projects/${alpha.id}/tasks`,
      z.array(z.object({ id: z.string() })),
    );
    expect(recent.map((t) => t.id)).not.toContain(done.id);

    const first = await createTask(alpha, { title: 'Groundwork' });
    const waiting = await createTask(alpha, {
      title: 'Follow-through',
      dependsOn: [first.id],
      external: linear('AMP-16'),
    });
    await createTask(alpha, { title: 'A longer key', external: linear('AMP-160') });
    await createTask(beta, { title: 'Same key elsewhere', external: linear('AMP-16', 'beta') });
    await createTask(beta, { title: 'Only linked in beta', external: linear('AMP-57') });
    // Neither a title, nor a URL in the text, nor a removed task's link is a match.
    await createTask(alpha, {
      title: 'AMP-57 importer',
      description: 'See https://linear.app/demo/issue/AMP-57',
    });
    const removed = await createTask(alpha, { title: 'Removed', external: linear('AMP-57') });
    await api.post(`/tasks/${removed.id}/remove`, z.unknown());
    const before = await api.get(`/projects/${alpha.id}/tasks?history=all`, z.unknown());

    const ofAlpha = { id: alpha.id, name: 'alpha' };
    const finished = {
      key: 'AMP-56',
      found: true,
      task: {
        id: done.id,
        title: 'Finished long ago',
        status: 'done',
        boardStatus: 'done',
        parked: null,
        external: linear('AMP-56'),
        workstreamId: doneRun,
        dependsOn: [],
        unmetDependencies: [],
      },
    };
    expect(await json('linked', 'alpha', 'AMP-56', 'AMP-57')).toEqual({
      format: 1,
      project: ofAlpha,
      results: [finished, { key: 'AMP-57', found: false }],
    });
    expect(await json('linked', alpha.id, 'AMP-16', 'AMP-1')).toEqual({
      format: 1,
      project: ofAlpha,
      results: [
        {
          key: 'AMP-16',
          found: true,
          task: {
            id: waiting.id,
            title: 'Follow-through',
            status: 'open',
            boardStatus: waiting.boardStatus,
            parked: false,
            external: linear('AMP-16'),
            workstreamId: null,
            dependsOn: [first.id],
            unmetDependencies: [{ taskId: first.id, title: 'Groundwork', hold: 'unfinished' }],
          },
        },
        { key: 'AMP-1', found: false },
      ],
    });
    expect(await api.get(`/projects/${alpha.id}/tasks?history=all`, z.unknown())).toEqual(before);

    expect(await refused('linked', 'alpha')).toContain('usage: linked');
    for (const bad of ['amp-56', 'AMP', 'https://linear.app/demo/issue/AMP-56', 'AMP-56,AMP-57'])
      expect(await refused('linked', 'alpha', 'AMP-56', bad)).toContain(`${bad} isn't`);
    const tooMany = Array.from({ length: 101 }, (_, i) => `AMP-${String(i + 1)}`);
    expect(await refused('linked', 'alpha', ...tooMany)).toContain('at most 100');
    expect(await refused('linked', 'gamma', 'AMP-56')).toContain('No project gamma');
    const twin = await createProject('alpha');
    const ambiguous = await refused('linked', 'alpha', 'AMP-56');
    expect(ambiguous).toContain(alpha.id);
    expect(ambiguous).toContain(twin.id);
    expect((await cli('help', 'linked')).stdout).toContain(
      'usage: node tendb.mjs linked <projectId|name> <issue-key>...\neffect: read\n',
    );

    // A read that fails says so; it is never a list of missing links.
    await daemon.stop();
    expect(await refused('linked', alpha.id, 'AMP-56')).toContain('10db');
  });
});
