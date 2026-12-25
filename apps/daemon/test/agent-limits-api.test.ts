import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AGENT_SKILL_TOKEN_FILE,
  type AccountId,
  AccountKind,
  ANSWERER_HEADER,
  Answerer,
  BuilderToolName,
  CardDecider,
  DecisionRule,
  JudgeDecision,
  PlaybookDto,
  ProjectDto,
  RadarSettingsDto,
  StepRole,
  TaskDto,
} from '@10db/contracts';
import { getAccountRow, getProject, getTask, insertAccount, pageActivity } from '@10db/db';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RunningDaemon } from '../src/daemon';
import { postNotice } from '../src/inbox';
import { FakeAdapter } from '../src/sessions';
import { startDaemonWithProfiles } from './daemon-with-profiles';
import { createTempRepo, tempDir, type TempDir } from './fixtures';

// What an open action keeps for the builder: the agents' token is refused it whole and nothing is stored, and
// the builder's own call stores it.

let data: TempDir;
let repo: { path: string; cleanup(): void };
let other: { path: string; cleanup(): void };
let daemon: RunningDaemon;
let project: ProjectDto;
let agentToken: string;

const AGENT = 'agent';
const BUILDER = 'builder';

async function send(as: string, method: string, path: string, body?: unknown) {
  const res = await fetch(`${daemon.url}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(as === AGENT
        ? { Authorization: `Bearer ${agentToken}` }
        : { Authorization: `Bearer ${daemon.token}`, [ANSWERER_HEADER]: Answerer.Builder }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  const json: unknown = text === '' ? null : JSON.parse(text);
  return { status: res.status, text, json };
}

const stored = () => getProject(daemon.state.db, project.id);

const projectBody = (name: string, repoPath: string) => ({
  name,
  repoPath,
  gateCommand: 'true',
  workspaceMode: 'shared',
  areas: [{ name: 'src', globs: ['src/**'] }],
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
  daemon = await startDaemonWithProfiles({
    sandbox: null,
    dataDir: data.path,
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

    /** An Activity row that offers to put the project on the account. */
    const undoable = (key: string, accountId: AccountId): number => {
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
            undo: {
              state: 'undoable',
              action: { kind: 'move_project', projectId: project.id, accountId },
            },
          },
        });
      });
      const row = pageActivity(daemon.state.db, { pageSize: 50 }).rows.find((r) => r.key === key);
      if (row === undefined) throw new Error('no row');
      return row.seq;
    };
    const back = undoable('back-to-plan', plan);
    const onto = undoable('onto-billed', otherBilled);
    expect((await move(AGENT, { fallbackAccountId: null })).status).toBe(200);
    expect((await send(AGENT, 'POST', `/activity/${String(back)}/undo`)).status).toBe(204);
    expect(stored().accountId).toBe(plan);
    const refused = await send(AGENT, 'POST', `/activity/${String(onto)}/undo`);
    expect(refused.status, refused.text).toBe(403);
    expect(stored().accountId).toBe(plan);
    expect((await send(BUILDER, 'POST', `/activity/${String(onto)}/undo`)).status).toBe(204);
    expect(stored().accountId).toBe(otherBilled);
    expect((await move(AGENT, { accountId: plan })).status).toBe(200);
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

    expect((await send(BUILDER, 'PATCH', `/tasks/${held.id}`, landed)).status).toBe(200);
    expect(getTask(daemon.state.db, held.id).landing).toEqual({ kind: 'base' });
    expect((await send(BUILDER, 'PATCH', path, { landing: 'merge' })).status).toBe(200);
    expect(stored().landing).toBe('merge');
  });
});
