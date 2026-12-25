import { mkdirSync, readFileSync, realpathSync, rmdirSync, symlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  AGENT_SKILL_TOKEN_FILE,
  type AccountId,
  AccountKind,
  ANSWERER_HEADER,
  Answerer,
  BuilderToolName,
  CardDecider,
  ChatDto,
  ConversationItemKind,
  DecisionRule,
  fromAgent,
  fromTenDb,
  InboxKind,
  InboxState,
  JudgeDecision,
  KindDto,
  mintId,
  parseItemBody,
  PassOpenedDto,
  PassState,
  PlaybookDto,
  ProjectDto,
  QuestionCategory,
  RadarSettingsDto,
  StepRole,
  ShapeId,
  TaskDto,
  type TaskId,
  TaskMessageAuthor,
  type UndoAction,
  Urgency,
} from '@10db/contracts';
import {
  getAccountRow,
  getInboxItem,
  getPass,
  getProject,
  getTask,
  insertAccount,
  insertInboxItem,
  insertSystemNotice,
  listItems,
  listTaskThread,
  offerAllowThis,
  offerToAgent,
  pageActivity,
} from '@10db/db';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { linksForSession } from '../src/attachments';
import type { RunningDaemon } from '../src/daemon';
import { postNotice } from '../src/inbox';
import { FakeAdapter } from '../src/sessions';
import { startDaemonWithProfiles } from './daemon-with-profiles';
import { createTempRepo, tempDir, waitFor, type TempDir } from './fixtures';

// What an open action keeps for the builder: the agents' token is refused it whole and nothing is stored, and
// the builder's own call stores it.

let data: TempDir;
let repo: { path: string; cleanup(): void };
let other: { path: string; cleanup(): void };
/** The folder the repositories stand in, as the builder's home. */
let home: string;
let daemon: RunningDaemon;
let project: ProjectDto;
let agentToken: string;

const AGENT = 'agent';
const BUILDER = 'builder';

const ONLY_YOU_WRITE = 'This session has Full access, so only you can write in it';

const credentials = (as: string): Record<string, string> =>
  as === AGENT
    ? { Authorization: `Bearer ${agentToken}` }
    : { Authorization: `Bearer ${daemon.token}`, [ANSWERER_HEADER]: Answerer.Builder };

async function send(as: string, method: string, path: string, body?: unknown) {
  const res = await fetch(`${daemon.url}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...credentials(as) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  const json: unknown = text === '' ? null : JSON.parse(text);
  return { status: res.status, text, json };
}

/** Sends a message's form, as the window and the agents' CLI do. */
async function write(as: string, path: string, text: string) {
  const body = new FormData();
  body.set('text', text);
  const res = await fetch(`${daemon.url}${path}`, {
    method: 'POST',
    headers: credentials(as),
    body,
  });
  return { status: res.status, text: await res.text() };
}

const stored = () => getProject(daemon.state.db, project.id);

const projectBody = (name: string, repoPath: string) => ({
  name,
  repoPath,
  gateCommand: 'true',
  workspaceMode: 'shared',
  areas: [
    { name: 'src', globs: ['src/**'], role: 'page', route: '/' },
    { name: 'help', globs: ['help/**'], role: 'page', route: '/help' },
  ],
});

/** An account billed by use. */
const billedAccount = (label: string): AccountId =>
  daemon.state.write((ctx) =>
    insertAccount(
      ctx,
      { kind: AccountKind.AnthropicApiKey, label, payer: 'me', monthlyCapUsd: 50 },
      { configDirFor: (id) => join(data.path, 'accounts', id) },
    ),
  ).id;

beforeAll(async () => {
  data = tempDir('agent limits');
  repo = createTempRepo();
  other = createTempRepo();
  home = dirname(repo.path);
  daemon = await startDaemonWithProfiles({
    sandbox: null,
    dataDir: data.path,
    builderHome: home,
    port: 0,
    adapter: new FakeAdapter({}),
    logLevel: 'warn',
    caffeinate: () => null,
    watch: false,
  });
  agentToken = readFileSync(join(data.path, AGENT_SKILL_TOKEN_FILE), 'utf8');
  const made = await send(BUILDER, 'POST', '/projects', projectBody('demo', repo.path));
  project = ProjectDto.parse(made.json);
});
afterAll(async () => {
  await daemon.stop();
  repo.cleanup();
  other.cleanup();
  data.cleanup();
});

const PROJECT_FIELDS: Readonly<Record<string, unknown>> = {
  allowedCommands: ['make deploy'],
  sandboxLoopback: true,
  sandboxDocker: true,
  appStartCommand: 'make up',
  migrateCommand: 'make migrate',
  claudeHarnessSettings: '{"alwaysThinkingEnabled":true}',
  codexHarnessSettings: { features: { goals: true } },
  worktreeSeed: ['private'],
  guestAdapter: {
    framing: 'app',
    picker: 'inject',
    serviceWorker: 'refuse',
    data: 'perGeneration',
  },
  guestBrowserHosts: ['fonts.example.com'],
  autoCeilingUsd: 500,
  autoCeilingShare: 0.9,
  autoCeilingSessions: 400,
  budgetCeiling: 100,
  answerFromRecords: true,
};

describe('what an open action keeps for the builder', () => {
  it("refuses an agent each of a project's limits whole, and stores it for the builder", async () => {
    const path = `/projects/${project.id}`;
    for (const [field, value] of Object.entries(PROJECT_FIELDS)) {
      const before = stored();
      const refused = await send(AGENT, 'PATCH', path, { [field]: value, maxLanes: 7 });
      expect(refused.status, `${field}: ${refused.text}`).toBe(403);
      expect(refused.text).toContain(field);
      expect(stored(), field).toEqual(before);

      const kept = await send(BUILDER, 'PATCH', path, { [field]: value });
      expect(kept.status, `${field}: ${kept.text}`).toBe(200);
      expect(stored(), field).toMatchObject({ [field]: value });
      // The value it has already is no change.
      expect((await send(AGENT, 'PATCH', path, { [field]: value })).status, field).toBe(200);
    }
    expect((await send(AGENT, 'PATCH', path, { maxLanes: 3 })).status).toBe(200);
    expect(stored().maxLanes).toBe(3);
  });

  it('lets an agent add to a hazard, never take from one', async () => {
    const path = `/projects/${project.id}`;
    const deploy = {
      name: 'deploy',
      globs: ['infra/**', 'fly.toml'],
      commands: ['fly deploy', 'fly scale'],
      scope: 'project',
    };
    const kept = stored().hazards;
    expect((await send(BUILDER, 'PATCH', path, { hazards: [...kept, deploy] })).status).toBe(200);
    for (const less of [
      [],
      [{ ...deploy, name: 'release' }],
      [{ ...deploy, globs: ['infra/**'] }],
      [{ ...deploy, commands: ['fly deploy'] }],
      [{ ...deploy, scope: 'copy' }],
    ]) {
      const refused = await send(AGENT, 'PATCH', path, { hazards: [...kept, ...less] });
      expect(refused.status, `${JSON.stringify(less)}: ${refused.text}`).toBe(403);
      expect(refused.text).toContain('hazards');
    }
    const more = [
      { name: 'seeds', globs: ['seeds/**'], commands: [] },
      { ...deploy, commands: ['fly ssh', ...deploy.commands] },
      ...kept,
    ];
    const added = await send(AGENT, 'PATCH', path, { hazards: more });
    expect(added.status, added.text).toBe(200);
    expect(stored().hazards).toEqual(more);
    const undo = `${path}/hazard-assessment/additions/none`;
    expect((await send(AGENT, 'DELETE', undo)).status).toBe(403);
    expect((await send(BUILDER, 'PATCH', path, { hazards: kept })).status).toBe(200);
  });

  it('refuses an agent a new project with a limit of its own', async () => {
    const body = projectBody('new', other.path);
    for (const field of ['allowedCommands', 'sandboxDocker', 'appStartCommand', 'budgetCeiling']) {
      const refused = await send(AGENT, 'POST', '/projects', {
        ...body,
        [field]: PROJECT_FIELDS[field],
      });
      expect(refused.status, `${field}: ${refused.text}`).toBe(403);
      expect(refused.text).toContain(field);
    }
    const billed = billedAccount('New project key');
    for (const named of [{ accountId: billed }, { fallbackAccountId: billed }])
      expect((await send(AGENT, 'POST', '/projects', { ...body, ...named })).status).toBe(403);
    const made = await send(AGENT, 'POST', '/projects', body);
    expect(made.status, made.text).toBe(201);
  });

  it('lets an agent move work off an account billed by use, never onto one', async () => {
    const path = `/projects/${project.id}`;
    const plan = stored().accountId;
    const billed = billedAccount('Key');
    const otherBilled = billedAccount('Other key');
    const move = (as: string, body: object) => {
      const { accountId, fallbackAccountId } = stored();
      const expected = {
        expectedAccountId: accountId,
        expectedFallbackAccountId: fallbackAccountId,
      };
      return send(as, 'PATCH', path, { ...expected, ...body });
    };

    for (const named of [{ accountId: billed }, { fallbackAccountId: billed }]) {
      const refused = await move(AGENT, named);
      expect(refused.status, refused.text).toBe(403);
      expect(refused.text).toContain(Object.keys(named)[0]);
      expect(stored()).toMatchObject({ accountId: plan, fallbackAccountId: null });
    }
    expect((await move(BUILDER, { accountId: billed })).status).toBe(200);
    expect((await move(AGENT, { fallbackAccountId: otherBilled })).status).toBe(200);

    /** An Activity row that offers an undo. */
    const undoable = (key: string, action: UndoAction): number => {
      daemon.state.write((ctx) => {
        postNotice(ctx, {
          projectId: project.id,
          taskId: null,
          key,
          tone: 'info',
          line: key,
          body: key,
          decision: {
            by: CardDecider.Rule,
            rule: DecisionRule.MoveBack,
            confidence: null,
            undo: { state: 'undoable', action },
          },
        });
      });
      const row = pageActivity(daemon.state.db, { pageSize: 50 }).rows.find((r) => r.key === key);
      if (row === undefined) throw new Error('no row');
      return row.seq;
    };
    const toAccount = (accountId: AccountId): UndoAction => ({
      kind: 'move_project',
      projectId: project.id,
      accountId,
    });
    const back = undoable('back-to-plan', toAccount(plan));
    const onto = undoable('onto-billed', toAccount(otherBilled));
    expect((await move(AGENT, { fallbackAccountId: null })).status).toBe(200);
    expect((await send(AGENT, 'POST', `/activity/${String(back)}/undo`)).status).toBe(204);
    expect(stored().accountId).toBe(plan);
    const refused = await send(AGENT, 'POST', `/activity/${String(onto)}/undo`);
    expect(refused.status, refused.text).toBe(403);
    expect(stored().accountId).toBe(plan);
    expect((await send(BUILDER, 'POST', `/activity/${String(onto)}/undo`)).status).toBe(204);
    expect(stored().accountId).toBe(otherBilled);
    expect((await move(AGENT, { accountId: plan })).status).toBe(200);

    // Every other kind puts back only what 10db did, so an agent may ask for it: the move itself may still fail.
    const projectId = project.id;
    type Other = Exclude<UndoAction['kind'], 'move_project' | 'restore_project_fields'>;
    const others: Readonly<Record<Other, UndoAction>> = {
      forget_claim_deadlock: {
        kind: 'forget_claim_deadlock',
        a: mintId('Workstream'),
        b: mintId('Workstream'),
      },
      cancel_sign_in_repair: { kind: 'cancel_sign_in_repair', projectId, taskId: mintId('Task') },
      restore_worktree: {
        kind: 'restore_worktree',
        projectId,
        path: join(other.path, 'gone'),
        branch: 'gone',
        keptDir: null,
      },
      restore_tasks: { kind: 'restore_tasks', projectId, taskIds: [mintId('Task')] },
    };
    for (const [kind, action] of Object.entries(others)) {
      const asked = await send(AGENT, 'POST', `/activity/${String(undoable(kind, action))}/undo`);
      expect(asked.status, `${kind}: ${asked.text}`).not.toBe(403);
    }
  });

  it('lets an agent undo a settings change, never back to a looser limit', async () => {
    const path = `/projects/${project.id}`;
    const kept = stored();
    const billed = billedAccount('Undo key');
    const accounts = (accountId: AccountId) => {
      const now = stored();
      return {
        accountId,
        expectedAccountId: now.accountId,
        expectedFallbackAccountId: now.fallbackAccountId,
      };
    };
    /** An agent's change, and the row of it that Activity holds. */
    const changed = async (body: object): Promise<string> => {
      const done = await send(AGENT, 'PATCH', path, body);
      expect(done.status, done.text).toBe(200);
      const [row] = pageActivity(daemon.state.db, { pageSize: 1 }).rows;
      if (row === undefined) throw new Error('no row');
      return `/activity/${String(row.seq)}/undo`;
    };

    const lanes = await changed({ maxLanes: kept.maxLanes + 1 });
    expect((await send(AGENT, 'POST', lanes)).status).toBe(204);
    expect(stored().maxLanes).toBe(kept.maxLanes);

    const looser = [
      { field: 'accountId', loose: () => accounts(billed), tight: () => accounts(kept.accountId) },
      {
        field: 'landing',
        loose: () => ({ landing: 'merge' }),
        tight: () => ({ landing: 'hold' }),
      },
    ];
    for (const { field, loose, tight } of looser) {
      const set = await send(BUILDER, 'PATCH', path, loose());
      expect(set.status, set.text).toBe(200);
      const [was, undo] = [stored(), await changed(tight())];
      const now = stored();
      const refused = await send(AGENT, 'POST', undo);
      expect(refused.status, `${field}: ${refused.text}`).toBe(403);
      expect(refused.text).toContain(field);
      expect(stored()).toEqual(now);
      expect((await send(BUILDER, 'POST', undo)).status).toBe(204);
      expect(stored()).toMatchObject({ accountId: was.accountId, landing: was.landing });
      expect((await send(AGENT, 'PATCH', path, tight())).status).toBe(200);
    }
    expect((await send(BUILDER, 'PATCH', path, { landing: kept.landing })).status).toBe(200);
  });

  it("refuses an agent an account's caps and settings, the limits judge and Radar's spending", async () => {
    const id = billedAccount('Client key');
    const fields = {
      monthlyCapUsd: 900,
      payer: 'Client B',
      expectedIdentity: 'org-1',
      settings: {},
    };
    for (const [field, value] of Object.entries(fields)) {
      const refused = await send(AGENT, 'PATCH', `/accounts/${id}`, {
        label: 'Mine',
        [field]: value,
      });
      expect(refused.status, `${field}: ${refused.text}`).toBe(403);
      expect(refused.text).toContain(field);
    }
    expect(getAccountRow(daemon.state.db, id).label).toBe('Client key');
    expect((await send(AGENT, 'PATCH', `/accounts/${id}`, { label: 'Mine' })).status).toBe(200);
    expect((await send(BUILDER, 'PATCH', `/accounts/${id}`, { monthlyCapUsd: 900 })).status).toBe(
      200,
    );

    for (const patch of [
      { decisions: { [JudgeDecision.CrossesLimit]: { floor: 0.5 } } },
      { decisions: { [JudgeDecision.CrossesLimitSecond]: { floor: 0.5 } } },
      { accountId: id },
      // With no judge the limits have nobody to ask.
      { enabled: false },
      { enabled: true },
    ])
      expect((await send(AGENT, 'PATCH', '/judge', patch)).status, JSON.stringify(patch)).toBe(403);
    const open = { decisions: { [JudgeDecision.TaskRigor]: { floor: 0.5 } } };
    expect((await send(AGENT, 'PATCH', '/judge', open)).status).toBe(200);

    const radar = RadarSettingsDto.parse((await send(BUILDER, 'GET', '/settings/radar')).json);
    for (const change of [{ capTokens: radar.capTokens + 1 }, { everywhereAccountId: id }]) {
      const refused = await send(AGENT, 'PUT', '/settings/radar', { ...radar, ...change });
      expect(refused.status, refused.text).toBe(403);
      expect(refused.text).toContain(Object.keys(change)[0]);
      const kept = await send(BUILDER, 'PUT', '/settings/radar', { ...radar, ...change });
      expect(kept.status, kept.text).toBe(200);
      await send(BUILDER, 'PUT', '/settings/radar', radar);
    }
    const paused = await send(AGENT, 'PUT', '/settings/radar', { ...radar, paused: true });
    expect(RadarSettingsDto.parse(paused.json).paused).toBe(true);
  });

  it('keeps plan approval where a rigor has it, however a change would end it', async () => {
    const own = `/projects/${project.id}/playbook`;
    const approval = async (path: string, rigor: string) =>
      PlaybookDto.parse((await send(BUILDER, 'GET', path)).json).rows.find((r) => r.rigor === rigor)
        ?.approvesPlan.value;
    expect(await approval(own, 'critical')).toBe(true);
    for (const path of ['/playbook', own])
      for (const row of [
        { approvesPlan: false },
        { steps: [StepRole.Implement, StepRole.Review] },
      ]) {
        const refused = await send(AGENT, 'PUT', path, { rows: [{ rigor: 'critical', ...row }] });
        expect(refused.status, `${path}: ${refused.text}`).toBe(403);
      }
    // The project's own approval, cleared, falls back to a global row that has none.
    const light = (row: object) => ({ rows: [{ rigor: 'light', ...row }] });
    const planned = { steps: [StepRole.Plan, StepRole.Implement], approvesPlan: true };
    expect((await send(AGENT, 'PUT', own, light(planned))).status).toBe(200);
    expect((await send(AGENT, 'PUT', own, light({ approvesPlan: null }))).status).toBe(403);
    expect((await send(AGENT, 'PUT', own, light({ steps: null }))).status).toBe(403);
    expect(await approval(own, 'light')).toBe(true);
    // The project approves the plan its global row runs, which the global row itself never asks for.
    const runsPlan = { steps: planned.steps };
    expect((await send(BUILDER, 'PUT', '/playbook', light(runsPlan))).status).toBe(200);
    expect((await send(BUILDER, 'PUT', own, light({ steps: null }))).status).toBe(200);
    expect((await send(AGENT, 'PUT', '/playbook', light({ steps: null }))).status).toBe(403);
    expect((await send(AGENT, 'PUT', own, light({ approvesPlan: false }))).status).toBe(403);
    expect((await send(AGENT, 'PUT', own, light({ reviewRounds: 2 }))).status).toBe(200);
    expect((await send(BUILDER, 'PUT', own, light({ approvesPlan: false }))).status).toBe(200);
    expect(await approval(own, 'light')).toBe(false);
  });

  it('keeps plan approval where a kind brings it, however a change would end it', async () => {
    const own = `/projects/${project.id}/playbook`;
    const light = (row: object) => ({ rows: [{ rigor: 'light', ...row }] });
    const kind = async (body: object) => {
      const made = await send(BUILDER, 'POST', '/kinds', body);
      expect(made.status, made.text).toBe(201);
      return `/kinds/${KindDto.parse(made.json).id}`;
    };
    // One kind raises a task to a rigor that asks for approval, from an area too; the other adds the plan a rigor lacks.
    const raises = await kind({
      key: 'billing',
      label: 'Billing',
      minimumRigor: 'critical',
      impliedBy: ['src'],
    });
    const plans = await kind({ key: 'sketch', label: 'Sketch', addsSteps: [StepRole.Plan] });
    const asks = { steps: [StepRole.Implement], approvesPlan: true };
    expect((await send(BUILDER, 'PUT', own, light(asks))).status).toBe(200);

    const ending: [method: string, path: string, body?: object][] = [
      ['PATCH', raises, { minimumRigor: null }],
      ['PATCH', raises, { minimumRigor: 'careful' }],
      ['PATCH', raises, { impliedBy: [] }],
      ['DELETE', raises],
      ['PATCH', plans, { addsSteps: [] }],
      ['PATCH', plans, { minimumRigor: 'careful' }],
      ['DELETE', plans],
      ['POST', '/kinds', { key: 'heavy', label: 'Heavy', minimumRigor: 'careful' }],
      ['PUT', own, light({ approvesPlan: false })],
    ];
    const before = (await send(BUILDER, 'GET', '/kinds')).text;
    for (const [method, path, body] of ending) {
      const refused = await send(AGENT, method, path, body);
      expect(refused.status, `${method} ${JSON.stringify(body)}: ${refused.text}`).toBe(403);
      expect(refused.text).toContain('Only you can do this');
      expect(refused.text).toContain('plans');
    }
    expect((await send(BUILDER, 'GET', '/kinds')).text).toBe(before);
    for (const path of [raises, plans])
      expect((await send(AGENT, 'PATCH', path, { label: 'Renamed' })).status).toBe(200);
    for (const [method, path, body] of ending)
      expect((await send(BUILDER, method, path, body)).status, `${method} ${path}`).toBeLessThan(
        300,
      );
  });

  it("records a rigor and kinds an agent sets as the agent's, and never takes the builder's", async () => {
    const task = { title: 'Gamma', acceptanceCriteria: ['it exists'], areas: ['src'] };
    const set = { rigor: 'careful', kinds: [{ key: 'dependency', source: 'builder' }] };
    const made = async (as: string) =>
      TaskDto.parse(
        (await send(as, 'POST', `/projects/${project.id}/tasks`, { ...task, ...set })).json,
      );
    const changed = async (as: string, id: TaskId, body: object) =>
      TaskDto.parse((await send(as, 'PATCH', `/tasks/${id}`, body)).json);

    const agents = await made(AGENT);
    expect.soft(agents).toMatchObject({
      rigorSource: 'agent',
      kinds: [{ key: 'dependency', source: 'agent' }],
    });
    expect.soft(await changed(AGENT, agents.id, { rigor: 'critical' })).toMatchObject({
      rigor: 'critical',
      rigorSource: 'agent',
    });
    expect(await changed(BUILDER, agents.id, { rigor: 'critical' })).toMatchObject({
      rigorSource: 'builder',
    });

    const yours = await made(BUILDER);
    const both = [...set.kinds, { key: 'migration', source: 'builder' }];
    expect(await changed(AGENT, yours.id, { rigor: 'careful', kinds: both })).toMatchObject({
      rigorSource: 'builder',
      kinds: [
        { key: 'dependency', source: 'builder' },
        { key: 'migration', source: 'agent' },
      ],
    });
  });

  it('never lets an agent make held work land by itself, over the API or the builder tools', async () => {
    const path = `/projects/${project.id}`;
    const task = { title: 'Alpha', acceptanceCriteria: ['it exists'], areas: ['src'] };
    const made = async (as: string, body: object = {}) =>
      send(as, 'POST', `${path}/tasks`, { ...task, ...body });
    const free = TaskDto.parse((await made(AGENT, { landing: { kind: 'base' } })).json);
    expect((await send(AGENT, 'PATCH', path, { landing: 'hold' })).status).toBe(200);

    for (const [field, value] of Object.entries({ landing: 'merge', delivery: 'pull_request' })) {
      const refused = await send(AGENT, 'PATCH', path, { [field]: value });
      expect(refused.status, `${field}: ${refused.text}`).toBe(403);
      expect(refused.text).toContain(field);
    }
    expect(stored()).toMatchObject({ landing: 'hold', delivery: 'local' });
    expect((await made(AGENT, { landing: { kind: 'base' } })).status).toBe(403);
    const held = TaskDto.parse((await made(AGENT)).json);
    expect(held.landing).toEqual({ kind: 'hold' });
    const landed = { landing: { kind: 'base' } };
    expect((await send(AGENT, 'PATCH', `/tasks/${held.id}`, landed)).status).toBe(403);
    expect((await send(AGENT, 'PATCH', `/tasks/${free.id}`, landed)).status).toBe(200);

    const client = new Client({ name: 'test', version: '0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${daemon.url}/builder/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${agentToken}` } },
      }),
    );
    const tool = async (name: string, args: Record<string, unknown>) =>
      JSON.stringify(await client.callTool({ name, arguments: args }));
    const edit = { taskId: held.id, ...landed };
    expect(await tool(BuilderToolName.EditTask, edit)).toContain('Only you can do this');
    const create = { projectId: project.id, why: 'w', description: 'd', ...task, ...landed };
    expect(await tool(BuilderToolName.CreateTask, create)).toContain('Only you can do this');
    await client.close();
    expect(getTask(daemon.state.db, held.id).landing).toEqual({ kind: 'hold' });

    // Nor merge it: a session's branch, or a pass, which with no pull request lands as it closes.
    const chat = ChatDto.parse(
      (await send(AGENT, 'POST', '/chats', { projectId: project.id, model: null, tabPosition: 0 }))
        .json,
    );
    const page = TaskDto.parse((await made(AGENT, { title: 'A page' })).json);
    const { pass } = PassOpenedDto.parse(
      (await send(AGENT, 'POST', `${path}/passes`, { name: 'Held', taskIds: [page.id] })).json,
    );
    await waitFor(() => getPass(daemon.state.db, pass.id).copy.state === 'ready');
    const merges: [path: string, body: object][] = [
      [`/chats/${chat.id}/merge`, {}],
      [
        `/passes/${pass.id}/close`,
        {
          token: 'of other lists',
          pages: [{ taskId: page.id, choice: 'take_out' }],
          files: [],
          shared: [],
        },
      ],
      [`/passes/${pass.id}/close/continue`, {}],
      [`/batches/${pass.batchId}/ship`, {}],
    ];
    for (const [merge, body] of merges) {
      const refused = await send(AGENT, 'POST', merge, body);
      expect.soft(refused.status, `${merge}: ${refused.text}`).toBe(403);
      expect.soft(refused.text, merge).toContain('held for you to merge');
    }
    expect((await send(BUILDER, 'POST', `/passes/${pass.id}/abandon`)).status).toBe(200);
    await waitFor(() => getPass(daemon.state.db, pass.id).state === PassState.Abandoned);

    expect((await send(BUILDER, 'PATCH', `/tasks/${held.id}`, landed)).status).toBe(200);
    expect(getTask(daemon.state.db, held.id).landing).toEqual({ kind: 'base' });
    expect((await send(BUILDER, 'PATCH', path, { landing: 'merge' })).status).toBe(200);
    expect(stored().landing).toBe('merge');

    // One task held by itself is held too, in a project whose other work lands when it passes.
    const alone = TaskDto.parse(
      (await made(BUILDER, { title: 'Held alone', landing: { kind: 'hold' } })).json,
    );
    const opened = PassOpenedDto.parse(
      (await send(AGENT, 'POST', `${path}/passes`, { name: 'One held', taskIds: [alone.id] })).json,
    );
    await waitFor(() => getPass(daemon.state.db, opened.pass.id).copy.state === 'ready');
    const lands = await send(AGENT, 'POST', `/passes/${opened.pass.id}/close/continue`, {});
    expect(lands.status, lands.text).toBe(403);
    expect(lands.text).toContain('held for you to merge');
    expect((await send(BUILDER, 'POST', `/passes/${opened.pass.id}/abandon`)).status).toBe(200);
    await waitFor(() => getPass(daemon.state.db, opened.pass.id).state === PassState.Abandoned);
  });

  it("links for an agent only what is in the project's repository", async () => {
    const task = TaskDto.parse(
      (
        await send(AGENT, 'POST', `/projects/${project.id}/tasks`, {
          title: 'Delta',
          acceptanceCriteria: ['it exists'],
          areas: ['src'],
        })
      ).json,
    );
    const links = `/tasks/${task.id}/links`;
    const outside = join(other.path, 'notes');
    mkdirSync(outside);
    symlinkSync(outside, join(repo.path, 'leads-out'));
    mkdirSync(join(repo.path, 'guides'));
    for (const path of [outside, join(repo.path, 'leads-out')]) {
      const refused = await send(AGENT, 'POST', links, { path });
      expect.soft(refused.status, `${path}: ${refused.text}`).not.toBe(201);
    }
    expect((await send(AGENT, 'POST', links, { path: outside })).text).toContain('--attach');
    const inside = join(repo.path, 'guides');
    const linked = await send(AGENT, 'POST', links, { path: inside });
    expect(linked.status, linked.text).toBe(201);
    expect((await send(BUILDER, 'POST', links, { path: outside })).status).toBe(201);

    // A folder an agent swaps for a link out of the repository opens nothing.
    const opens = () =>
      linksForSession({ home, dataDir: data.path }, daemon.state.db, task.id).rules.map(
        (rule) => rule.pattern,
      );
    expect(opens()).toContain(inside);
    rmdirSync(inside);
    symlinkSync(outside, inside);
    expect(opens()).toEqual(
      [outside, realpathSync(outside)].filter((p, i, all) => all.indexOf(p) === i),
    );
  });

  it("stores what an agent writes under its mark, and keeps Full access and a go-ahead the builder's", async () => {
    const db = daemon.state.db;
    const made = async (title: string, description = '', area = 'src') =>
      TaskDto.parse(
        (
          await send(BUILDER, 'POST', `/projects/${project.id}/tasks`, {
            title,
            description,
            acceptanceCriteria: ['it exists'],
            areas: [area],
          })
        ).json,
      );
    const said = (task: TaskDto) =>
      listTaskThread(db, task.id)
        .filter((m) => m.author === TaskMessageAuthor.Builder)
        .map((m) => m.body);

    // A task's thread, and what its notices offer to send.
    const task = await made('Beta');
    const thread = `/tasks/${task.id}/thread`;
    expect((await write(AGENT, thread, 'Use the new form')).status).toBe(201);
    expect((await write(BUILDER, thread, 'Keep the old one')).status).toBe(201);
    const offer = daemon.state.write((ctx) => {
      const failed = insertSystemNotice(ctx, task.id, 'The check failed.');
      offerToAgent(ctx, failed.id, 'Fix the check');
      return failed.id;
    });
    expect((await send(AGENT, 'POST', `${thread}/${offer}/send-to-agent`)).status).toBe(201);
    expect(said(task)).toEqual([
      fromAgent('Use the new form'),
      'Keep the old one',
      fromAgent('Fix the check'),
    ]);

    // A page's first message, given or the description in its place, as the pass opens and as a page joins.
    const pages = [await made('Page one', 'Tidy the form'), await made('Page two', '', 'help')];
    const opened = await send(AGENT, 'POST', `/projects/${project.id}/passes`, {
      name: 'Polish',
      taskIds: [pages[0]?.id],
    });
    expect(opened.status, opened.text).toBe(200);
    const { pass } = PassOpenedDto.parse(opened.json);
    await waitFor(() => getPass(db, pass.id).copy.state === 'ready');
    const joined = await send(AGENT, 'POST', `/passes/${pass.id}/pages`, {
      pages: [],
      taskIds: [pages[1]?.id],
      firstMessage: 'Start with the header',
    });
    expect(joined.status, joined.text).toBe(200);
    expect(pages.map(said)).toEqual([
      [fromTenDb('Tidy the form')],
      [fromAgent('Start with the header')],
    ]);
    const [page] = pages;
    if (page === undefined) throw new Error('no page');
    // Closing the pass signs no page off for the builder; its other choices are an agent's too.
    const close = (choice: string) =>
      send(AGENT, 'POST', `/passes/${pass.id}/close`, {
        token: 'of other lists',
        pages: [{ taskId: page.id, choice }],
        files: [],
        shared: [],
      });
    const signsOff = await close('sign_off');
    expect.soft(signsOff.status, signsOff.text).toBe(403);
    expect.soft(signsOff.text).toContain('it is an approval meant for you');
    const takesOut = await close('take_out');
    expect(takesOut.status, takesOut.text).toBe(200);
    expect(takesOut.text).toContain('"changed"');
    const goAhead = daemon.state.write((ctx) => {
      const stopped = insertSystemNotice(ctx, page.id, 'Auto mode stopped a call.');
      offerAllowThis(ctx, stopped.id, 'I approve this exact Bash call.');
      return stopped.id;
    });
    const approve = `/tasks/${page.id}/thread/${goAhead}/send-to-agent`;
    const refused = await send(AGENT, 'POST', approve);
    expect(refused.status, refused.text).toBe(403);
    expect(refused.text).toContain('it is an approval meant for you');
    expect(said(page)).toEqual([fromTenDb('Tidy the form')]);
    expect((await send(BUILDER, 'POST', approve)).status).toBe(201);
    expect(said(page)).toEqual([fromTenDb('Tidy the form'), 'I approve this exact Bash call.']);

    // A session, until the builder gives it Full access.
    const chat = ChatDto.parse(
      (
        await send(AGENT, 'POST', '/chats', {
          projectId: project.id,
          model: null,
          tabPosition: 0,
        })
      ).json,
    );
    const messages = `/conversations/${chat.conversationId}/messages`;
    const texts = () =>
      listItems(db, chat.conversationId, {}).flatMap((item) =>
        item.kind === ConversationItemKind.Message
          ? [parseItemBody(item.kind, item.body).text]
          : [],
      );
    expect((await write(AGENT, messages, 'Look at the header')).status).toBe(202);
    expect(texts()).toEqual([fromAgent('Look at the header')]);
    const full = await send(BUILDER, 'PATCH', `/chats/${chat.id}`, { fullAccess: true });
    expect(full.status, full.text).toBe(200);
    for (const path of [messages, `/conversations/${chat.conversationId}/redo`]) {
      const kept = await write(AGENT, path, 'And run it');
      expect(kept.status, kept.text).toBe(403);
      expect(kept.text).toContain(ONLY_YOU_WRITE);
    }
    // Nor by what has 10db write to it: a Plan's buttons, where it works, or a card it waits on.
    const { planId } = ChatDto.parse((await send(BUILDER, 'POST', `/chats/${chat.id}/plan`)).json);
    const plan = ShapeId.parse(planId);
    const question = daemon.state.write((ctx) =>
      insertInboxItem(ctx, {
        projectId: project.id,
        kind: InboxKind.Question,
        title: 'Which header?',
        body: 'Pick one.',
        options: [{ label: 'The old one', description: 'As it is.' }],
        recommendation: null,
        category: QuestionCategory.Product,
        urgency: Urgency.Normal,
        detail: { conversationId: chat.conversationId },
        foldKey: null,
        targets: [],
      }),
    );
    const roads: [path: string, body: object][] = [
      [`/conversations/${chat.conversationId}/send-now`, {}],
      [`/shapes/${plan}/rehearse`, {}],
      [`/shapes/${plan}/review`, {}],
      [`/shapes/${plan}/design-review`, {}],
      [`/shapes/${plan}/attachments/${mintId('ShapeAttachment')}/figma`, { action: 'open' }],
      [`/chats/${chat.id}/work`, { place: 'here' }],
      [`/inbox/${question.id}/answer`, { choice: 'The old one' }],
    ];
    for (const [path, body] of roads) {
      const kept = await send(AGENT, 'POST', path, body);
      expect.soft(kept.status, `${path}: ${kept.text}`).toBe(403);
      expect.soft(kept.text, path).toContain(ONLY_YOU_WRITE);
    }
    expect(texts()).toEqual([fromAgent('Look at the header')]);
    expect(getInboxItem(db, question.id).state).toBe(InboxState.Open);
  });
});
