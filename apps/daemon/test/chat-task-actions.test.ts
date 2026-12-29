import {
  AccountKind,
  ANSWERER_HEADER,
  Answerer,
  ChatDto,
  InboxKind,
  JudgeKind,
  QuestionCategory,
  TaskStatus,
  Urgency,
  WorkstreamState,
  type ProjectDto,
  type ProjectId,
  type TaskId,
} from '@10db/contracts';
import {
  getInboxItem,
  getTask,
  insertAccount,
  insertInboxItem,
  latestWorkstreamOf,
  listInbox,
  patchProject,
  setTaskStatus,
  transitionWorkstream,
} from '@10db/db';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Judge } from '../src/judge';
import { FakeAdapter } from '../src/sessions';
import { seedProject, seedTask } from './api-client';
import { useApiDaemon } from './api-daemon';
import { chatWorld, type ChatWorld } from './chat-world';
import { createTempRepo, waitFor } from './fixtures';

// What a chat's agent does when the builder tells it to: cancel, close, make a task wait and start it
// later, through the daemon's own services and the chat's MCP server.

let adapter: FakeAdapter;
const app = useApiDaemon('chat task actions', () => {
  adapter = new FakeAdapter({});
  return { adapter, logLevel: 'error' };
});
const api = () => app.api();

/** What one tool call answered: its parsed result, or the sentence it was refused with. */
interface Answer {
  readonly refused: string | null;
  readonly result: unknown;
}
type Call = (tool: string, args: Record<string, unknown>) => Promise<Answer>;

/** Moves the project onto the kind of account; a seeded one is on a Claude plan already. */
function useAccount(projectId: ProjectId, kind: AccountKind): void {
  if (kind !== AccountKind.CodexSignin) return;
  app.daemon.state.write((ctx) => {
    const account = insertAccount(
      ctx,
      { kind, label: 'ChatGPT plan' },
      { configDirFor: (id) => `${app.data.path}/accounts/${id}/codex` },
    );
    patchProject(ctx, projectId, { accountId: account.id });
  });
}

async function project(kind: AccountKind): Promise<ProjectDto> {
  const made = await seedProject(api(), app.repo.path);
  useAccount(made.id, kind);
  return made;
}

/** A turn of a new chat in the project that runs `act` against the chat's own tools. */
async function inChat<T>(projectId: ProjectId, act: (call: Call) => Promise<T>): Promise<T> {
  const chat = await api().post('/chats', ChatDto, { projectId, model: null, tabPosition: 0 });
  const done = new Promise<T>((resolve, reject) => {
    adapter.shapeBehaviour = async (turn) => {
      const client = new Client({ name: 'fake-chat', version: '0.0.0' });
      try {
        await client.connect(
          new StreamableHTTPClientTransport(new URL(turn.spec.mcp.url), {
            requestInit: { headers: { Authorization: `Bearer ${turn.spec.mcp.token}` } },
          }),
        );
        resolve(
          await act(async (tool, args) => {
            const answer = await client.callTool({ name: tool, arguments: args });
            const content = z
              .array(z.object({ type: z.literal('text'), text: z.string() }))
              .parse(answer.content);
            const text = content.map((part) => part.text).join('');
            return answer.isError === true
              ? { refused: text, result: null }
              : { refused: null, result: JSON.parse(text) as unknown };
          }),
        );
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      } finally {
        await client.close();
      }
      return { text: 'Done.' };
    };
  });
  const sent = await fetch(`${app.daemon.url}/conversations/${chat.conversationId}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${app.daemon.token}`,
      [ANSWERER_HEADER]: Answerer.Builder,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ text: 'Go ahead.', mentions: [] }),
  });
  expect(sent.status).toBe(202);
  return done;
}

const runOf = (taskId: TaskId) => latestWorkstreamOf(app.daemon.state.db, taskId);
const openCards = () => listInbox(app.daemon.state.db, { states: ['OPEN'] });

/** A task whose run failed, walked there the way the runner would. */
async function failedTask(projectId: ProjectId, title: string): Promise<TaskId> {
  const task = await seedTask(api(), projectId, title);
  await api().send('POST', `/tasks/${task.id}/start`);
  await expect.poll(() => runOf(task.id)?.state, { timeout: 10_000 }).toBe('STARTING');
  const run = runOf(task.id);
  if (run === undefined) throw new Error('the start made no run');
  for (const to of [WorkstreamState.Running, WorkstreamState.Failed])
    app.daemon.state.write((ctx) => transitionWorkstream(ctx, run.id, { to, fence: null }));
  return task.id;
}

describe.each([AccountKind.ClaudeSubscription, AccountKind.CodexSignin] as const)(
  "a chat's task actions on a %s account",
  (kind) => {
    it('cancels a run and then removes the task it filed, with no card', async () => {
      const { id: projectId } = await project(kind);
      await inChat(projectId, async (call) => {
        const made = await call('create_task', {
          title: 'Filed here',
          acceptanceCriteria: ['It works'],
          areas: ['src'],
        });
        const { taskId } = z.object({ taskId: z.string() }).parse(made.result);
        const id = taskId as TaskId;
        expect((await call('start_task', { taskId })).refused).toBeNull();

        expect((await call('remove_task', { taskId })).refused).toContain('cancel_run');
        expect((await call('cancel_run', { taskId })).result).toMatchObject({ done: true });
        expect(runOf(id)?.state).toBe(WorkstreamState.Cancelled);
        expect((await call('cancel_run', { taskId })).refused).toContain('no run to cancel');

        expect((await call('remove_task', { taskId })).refused).toBeNull();
        expect(getTask(app.daemon.state.db, id).status).toBe(TaskStatus.Cancelled);
      });
      // 10db's own account notices are no ask of the builder.
      expect(openCards().filter((card) => card.kind === InboxKind.Permission)).toEqual([]);
    });

    it('closes a failed task it did not file, with no card to remove it', async () => {
      const { id: projectId } = await seedProject(api(), app.repo.path);
      // The run fails before the move: this daemon has no Codex to launch a lane with.
      const taskId = await failedTask(projectId, 'Failed one');
      useAccount(projectId, kind);
      await inChat(projectId, async (call) => {
        expect((await call('remove_task', { taskId })).refused).toContain('close_task');
        expect((await call('close_task', { taskId })).result).toMatchObject({ done: true });
      });
      // A closed task leaves the project's list, as a removed one does.
      expect(getTask(app.daemon.state.db, taskId).status).toBe(TaskStatus.Cancelled);
    });

    it("refuses another project's task and card, and changes neither", async () => {
      const { id: projectId } = await project(kind);
      const other = createTempRepo();
      try {
        const theirs = await seedProject(api(), other.path);
        const task = await seedTask(api(), theirs.id, 'Theirs');
        const card = app.daemon.state.write((ctx) =>
          insertInboxItem(ctx, {
            projectId: theirs.id,
            kind: InboxKind.Question,
            title: 'Keep the old route?',
            body: 'Two callers still use it.',
            options: [{ label: 'Keep it', description: 'Nothing breaks' }],
            recommendation: null,
            category: QuestionCategory.Engineering,
            urgency: Urgency.Normal,
            detail: null,
            foldKey: null,
            targets: [],
          }),
        );
        await inChat(projectId, async (call) => {
          for (const tool of [
            'cancel_run',
            'close_task',
            'hold_task',
            'retry_task',
            'ship_batch',
            'abandon_batch',
          ])
            expect((await call(tool, { taskId: task.id })).refused, tool).toContain(
              'in another project',
            );
          expect(
            (await call('answer_card', { cardId: card.id, choice: 'Keep it' })).refused,
          ).toContain('in another project');
        });
        expect(getInboxItem(app.daemon.state.db, card.id).state).toBe('OPEN');
      } finally {
        other.cleanup();
      }
    });

    it('queues a start that waits, says on what, and starts it once that is done', async () => {
      const { id: projectId, accountId } = await seedProject(api(), app.repo.path);
      useAccount(projectId, kind);
      const first = await seedTask(api(), projectId, 'First');
      const second = await seedTask(api(), projectId, 'Second');
      await inChat(projectId, async (call) => {
        expect(
          (await call('edit_task', { taskId: second.id, dependsOn: [first.id] })).refused,
        ).toBeNull();
        expect((await call('start_task', { taskId: second.id })).result).toEqual({
          done: true,
          queued: true,
          waitingOn: ['First'],
        });
      });
      // A tick leaves it queued while the prerequisite is open.
      app.daemon.scheduler.requestTick();
      expect(runOf(second.id)?.state).toBe(WorkstreamState.Queued);

      app.daemon.state.write((ctx) => {
        // Back to the seeded plan for the launch: this daemon has no Codex to run a lane with.
        patchProject(ctx, projectId, { accountId });
        setTaskStatus(ctx, first.id, TaskStatus.Done);
      });
      app.daemon.scheduler.requestTick();
      await expect
        .poll(() => runOf(second.id)?.state, { timeout: 10_000 })
        .not.toBe(WorkstreamState.Queued);
    });
  },
);

describe("a chat on 10db's judge", () => {
  let w: ChatWorld;
  afterEach(async () => {
    await w.close();
  });

  it('has the judge read a cancel before it runs', async () => {
    const read: string[] = [];
    w = chatWorld({
      judgeKind: JudgeKind.Tendb,
      judge: () => ({
        off: false,
        ready: () => Promise.resolve(true),
        choose: () => Promise.reject(new Error('nothing here is a choice')),
        assess: (request: Parameters<Judge['assess']>[0]) => {
          read.push(JSON.stringify(request));
          return Promise.reject(new Error('what it is shown is all this checks'));
        },
      }),
    });
    const chat = w.open();
    w.adapter.shapeBehaviour = async (turn) => {
      const call = {
        toolName: 'mcp__10db__cancel_run',
        input: { taskId: 'task-under-test' },
        toolUseId: 'tool-1',
      };
      expect(turn.guard(call).decision).toBe('allow');
      await turn.spec.judgeCall?.({
        ...call,
        cwd: '/repo',
        signal: turn.signal,
        hunk: null,
      });
      return { text: 'Done.' };
    };
    w.chat.send(
      chat.conversationId,
      { text: 'Cancel that run.', mentions: [], pictures: [] },
      Answerer.Builder,
    );
    await w.engine.settled(chat.conversationId);
    await waitFor(() => read[0]);
    expect(read[0]).toContain('cancel_run');
  });
});
