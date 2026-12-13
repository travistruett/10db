import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { buildAgentSkill } from '@10db/agent-skill';
import {
  AcceptanceChoice,
  InboxKind,
  mintId,
  ProjectDto,
  QuestionCategory,
  TaskDto,
  Urgency,
} from '@10db/contracts';
import { insertInboxItem, type NewInboxItem } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { RunningDaemon } from '../src/daemon';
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
});
