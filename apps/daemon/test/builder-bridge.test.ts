import { rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  AGENT_SKILL_TOKEN_FILE,
  BuilderToolName,
  ChatDto,
  mintId,
  ProjectDto,
  ShapeFileDto,
  TaskDto,
} from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { startDaemon, type RunningDaemon } from '../src/daemon';
import { FakeAdapter } from '../src/sessions';
import { apiClient } from './api-client';
import { createTempRepo, tempDir } from './fixtures';
import { initialize, spawnStdioRpc, type StdioRpc } from './stdio-rpc';

const daemonRoot = resolve(import.meta.dirname, '..');

let data: { path: string; cleanup(): void };
let worktrees: { path: string; cleanup(): void };
let repo: { path: string; cleanup(): void };
let daemon: RunningDaemon | null = null;
let rpc: StdioRpc;

const startOptions = () => ({
  sandbox: null,
  dataDir: data.path,
  worktreeRoot: worktrees.path,
  port: 0,
  adapter: new FakeAdapter({}),
  logLevel: 'warn' as const,
  caffeinate: () => null,
  watch: false as const,
  tickMs: 3_600_000,
});

beforeEach(async () => {
  data = tempDir('builder bridge');
  worktrees = tempDir('builder bridge worktrees');
  repo = createTempRepo();
  daemon = await startDaemon(startOptions());
  // The bridge as a client starts it: the entry file under tsx, with the client's own
  // environment, which holds a daemon variable that would not parse.
  rpc = spawnStdioRpc(
    process.execPath,
    ['--import', 'tsx', join(daemonRoot, 'src/builder-mcp.ts')],
    {
      cwd: daemonRoot,
      env: {
        PATH: process.env['PATH'] ?? '/usr/bin:/bin',
        HOME: data.path,
        TMPDIR: tmpdir(),
        GIT_CONFIG_GLOBAL: '/dev/null',
        TENDB_DATA_DIR: data.path,
        TENDB_PORT: 'abc',
      },
    },
  );
});
afterEach(async () => {
  await rpc.close();
  await daemon?.stop();
  repo.cleanup();
  data.cleanup();
  worktrees.cleanup();
});

const Text = z.object({
  content: z.array(z.object({ type: z.string(), text: z.string() })),
  isError: z.boolean().optional(),
});
const callTool = (name: string, args: Record<string, unknown>) =>
  rpc.request('tools/call', { name, arguments: args });

async function seedProject() {
  if (!daemon) throw new Error('no daemon');
  return apiClient(daemon.url, daemon.token).post('/projects', ProjectDto, {
    name: 'demo',
    repoPath: repo.path,
    gateCommand: 'true',
    workspaceMode: 'shared',
    areas: [{ name: 'src', globs: ['src/**'] }],
  });
}

/** A call as the name of a replaced tool is answered with it, its `<…>` filled in. */
const PrintedCall = z.object({
  command: z.string(),
  args: z.array(z.string()).optional(),
  input: z.record(z.string(), z.unknown()).optional(),
  cwd: z.string().optional(),
});

describe('the builder bridge over stdio, against a real daemon', () => {
  it('lists two tools, and answers the name of a tool they replaced with calls that work as printed', async () => {
    const init = await initialize(rpc);
    expect(init.result).toMatchObject({ serverInfo: { name: '10db-builder' } });

    const list = await rpc.request('tools/list');
    expect(list.message.id).toBe(list.id);
    const { tools } = z
      .object({ tools: z.array(z.object({ name: z.string() })) })
      .parse(list.message.result);
    expect(tools.map((tool) => tool.name)).toEqual(['tendb_read', 'tendb_run']);

    const project = await seedProject();
    const answers = new Map<string, string>();
    for (const name of Object.values(BuilderToolName)) {
      const { result } = (await callTool(name, { title: 'From a tool that went' })).message;
      expect(result).toMatchObject({ isError: true });
      answers.set(name, Text.parse(result).content[0]?.text ?? '');
    }
    if (!daemon) throw new Error('no daemon');
    const listed = apiClient(daemon.url, daemon.token);
    expect(await listed.get(`/projects/${project.id}/tasks`, z.array(TaskDto))).toEqual([]);

    const file = (name: string, content: Record<string, unknown>): string => {
      const path = join(repo.path, name);
      writeFileSync(path, JSON.stringify(content));
      return path;
    };
    const rationale = 'It fits';
    const filledIn = new Map<string, string>([
      ['projectId', project.id],
      ['your working folder, as an absolute path', repo.path],
      ['goalId', mintId('Goal')],
      ['taskId', mintId('Task')],
      ['decisionId', mintId('Decision')],
      ['decisionId|principleId', mintId('Decision')],
      ['principleId', mintId('Principle')],
      ['column name|state', 'backlog'],
      ['text', 'tests'],
      ['why', rationale],
      ['the summary', 'What we settled so far'],
      ['path', file('notes.txt', {})],
      ['patch.json', file('patch.json', { title: 'Two' })],
      ['changes.json', file('changes.json', { rationale })],
      ['decision.json', file('decision.json', { question: 'Which?', choice: 'This', rationale })],
      ['principle.json', file('rule.json', { statement: 'Test it', kind: 'policy', rationale })],
      [
        'draft.json',
        file('draft.json', {
          title: 'One',
          why: rationale,
          areas: ['src'],
          acceptanceCriteria: ['It exists'],
        }),
      ],
      [
        'bundle.json',
        file('bundle.json', {
          id: 'effort',
          projectId: project.id,
          title: 'An effort',
          origin: { kind: 'codex', at: '2026-12-25T10:00:00.000Z' },
          documents: [],
        }),
      ],
    ]);
    for (const [name, answer] of answers) {
      const calls = [...answer.matchAll(/^(tendb_\w+) (\{.*\})$/gm)];
      expect(calls, name).not.toEqual([]);
      for (const [, tool = '', printed = ''] of calls) {
        const json = printed.replace(/<([^>]+)>/g, (hole, of: string) => filledIn.get(of) ?? hole);
        const call = PrintedCall.parse(JSON.parse(json));
        const { result } = (await callTool(tool, call)).message;
        const text = Text.parse(result).content[0]?.text ?? '';
        // Only an id made up here is refused; any other refusal is of the call as it was printed.
        if (Text.parse(result).isError === true)
          expect(text, name).toMatch(/not found|^No (goal|open task) /);
        // What the next call of the same answer names.
        else if (call.args?.[0] === 'sessions.create') {
          const made = ChatDto.parse(JSON.parse(text));
          filledIn.set('chatId', made.id).set('conversationId', made.conversationId);
        } else if (call.args?.[0] === 'sessions.add-file')
          filledIn.set('fileId', ShapeFileDto.parse(JSON.parse(text)).id);
      }
    }
    expect(rpc.strayStdout).toEqual([]);
  });

  it('runs the skill commands as an agent, and only reads through the read tool', async () => {
    await initialize(rpc);
    const project = await seedProject();
    const draft = { title: 'From a command', acceptanceCriteria: ['It exists'], areas: ['src'] };
    const draftFile = join(repo.path, 'draft.json');
    const create = {
      command: 'create',
      args: [project.id, 'draft.json'],
      cwd: repo.path,
    };
    const run = async (tool: string, input: Record<string, unknown>) => {
      const called = await callTool(tool, input);
      const result = Text.parse(called.message.result);
      return { text: result.content[0]?.text ?? '', isError: result.isError === true };
    };

    writeFileSync(draftFile, JSON.stringify(draft));
    const refused = await run('tendb_run', create);
    expect(refused).toMatchObject({ isError: true });
    expect(refused.text).toContain('why: say in one sentence');

    writeFileSync(draftFile, JSON.stringify({ ...draft, why: 'It proves the channel' }));
    const readOnly = await run('tendb_read', create);
    expect(readOnly).toMatchObject({ isError: true });
    expect(readOnly.text).toContain('tendb_run');

    const created = await run('tendb_run', create);
    expect(created).toMatchObject({ isError: false });
    expect(created.text).toContain('Created tsk_');

    // Every tool carries the agents' token, never the UI's.
    rmSync(join(data.path, 'ui-token'));
    expect((await run('tendb_read', { command: 'status' })).isError).toBe(false);
    rmSync(join(data.path, AGENT_SKILL_TOKEN_FILE));
    const tokenless = await run('tendb_read', { command: 'status' });
    expect(tokenless).toMatchObject({ isError: true });
    expect(tokenless.text).toContain(AGENT_SKILL_TOKEN_FILE);
    expect(rpc.strayStdout).toEqual([]);
  });

  it('answers an error with the request id once the daemon has stopped', async () => {
    await initialize(rpc);
    await daemon?.stop();
    daemon = null;
    const called = await callTool('tendb_read', { command: 'status' });
    expect(called.message.id).toBe(called.id);
    expect(called.message.error?.message).toContain('10db is not running');
    // The tool list still works without a daemon.
    expect((await rpc.request('tools/list')).message.error).toBeUndefined();
  });
});
