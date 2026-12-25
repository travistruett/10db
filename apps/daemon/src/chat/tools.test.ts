import {
  Answerer,
  ChatToolName,
  ChatToolResult,
  InboxKind,
  QuestionCategory,
  TaskPatch,
  Urgency,
} from '@10db/contracts';
import { createTestStore, getTask, insertInboxItem, insertTask, patchTask } from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { seedWorkstream } from '../../test/fixtures';
import { createBuilderTools } from '../builder';
import { createEventBus, createStateStore } from '../events';
import { createChatTools, type ChatToolsDeps } from './tools';

let close: () => void = () => undefined;
afterEach(() => {
  close();
});

describe("a chat's edit_task", () => {
  // Value: protects=a chat can reword a stored criterion that only names a process, and Undo can put it back;
  // fails_when=the refusal for authored criteria also parses stored ones, so the edit is written and then
  // reported as failed; why_new=escaped bug found in review; no_claim=the desktop's Undo button is drawn
  it('replaces a stored process criterion, answers the old one, and takes it back on Undo', async () => {
    const world = createTestStore();
    close = world.close;
    const stored = 'Run the related checks, type checks, lint and independent review';
    const reworded = 'The API answers 404 for an unknown id';
    const { project } = seedWorkstream(world.store);
    const task = world.store.write((ctx) =>
      insertTask(ctx, project.id, { title: 'Alpha', acceptanceCriteria: [stored], areas: ['api'] }),
    ).value;
    const read = (id: typeof task.id) => getTask(world.store.db, id);
    // Only the services and deps an edit reaches are given; the rest are never called.
    const services = {
      getTask: read,
      patchTask: (id: typeof task.id, patch: TaskPatch) =>
        world.store.write((ctx) => patchTask(ctx, id, patch)).value,
    } as unknown as Parameters<typeof createBuilderTools>[0];
    const tools = createChatTools({
      state: createStateStore(world.store, createEventBus()),
      builder: createBuilderTools(services),
      getTask: read,
    } as unknown as ChatToolsDeps)({ projectId: project.id } as Parameters<
      ReturnType<typeof createChatTools>
    >[0]);

    const edit = (criterion: string) =>
      tools[ChatToolName.EditTask]({ taskId: task.id, acceptanceCriteria: [criterion] });
    const result = ChatToolResult.parse(await edit(reworded));

    expect(read(task.id).acceptanceCriteria).toEqual([reworded]);
    if (result.kind !== 'task_edit') throw new Error('not an edit');
    expect(result.previous.acceptanceCriteria).toEqual([stored]);

    // An authored process criterion is refused before anything is written.
    await expect(edit(stored)).rejects.toThrow('only names a process');
    expect(read(task.id).acceptanceCriteria).toEqual([reworded]);

    await services.patchTask(task.id, TaskPatch.parse(result.previous), Answerer.Builder);
    expect(read(task.id).acceptanceCriteria).toEqual([stored]);
  });
});

describe("a chat's get_task and get_inbox_card", () => {
  // Value: protects=a chat reads a task or an Inbox card whole only in its own project; fails_when=get_task,
  // offer_task_actions or get_inbox_card takes any id; why_new=permissions: they are the tools that hand a chat a
  // task's reports and plan and a card's words and detail; no_claim=what the answer holds
  it("read their own project's and refuse another project's", async () => {
    const world = createTestStore();
    close = world.close;
    const own = seedWorkstream(world.store);
    const other = seedWorkstream(world.store, { title: 'Theirs' });
    const tools = createChatTools({
      state: createStateStore(world.store, createEventBus()),
      builder: {},
      getTask: (id: typeof own.task.id) => getTask(world.store.db, id),
    } as unknown as ChatToolsDeps)({ projectId: own.project.id } as Parameters<
      ReturnType<typeof createChatTools>
    >[0]);

    expect(await tools[ChatToolName.GetTask]({ taskId: own.task.id })).toMatchObject({
      task: { id: own.task.id },
    });
    // A tool may refuse before it answers a promise, so each call is made inside one.
    const refused = async (call: () => Promise<unknown>) => {
      await expect((async () => call())()).rejects.toThrow('in another project');
    };
    await refused(() => tools[ChatToolName.GetTask]({ taskId: other.task.id }));
    await refused(() =>
      tools[ChatToolName.OfferTaskActions]({
        taskId: other.task.id,
        actions: [{ action: 'start' }],
      }),
    );

    const cardIn = (projectId: typeof own.project.id) =>
      world.store.write((ctx) =>
        insertInboxItem(ctx, {
          projectId,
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
      ).value;
    const card = cardIn(own.project.id);
    expect(await tools[ChatToolName.GetInboxCard]({ cardId: card.id })).toMatchObject({
      card: { id: card.id, answers: [{ number: 1, label: 'Keep it' }] },
    });
    await refused(() => tools[ChatToolName.GetInboxCard]({ cardId: cardIn(other.project.id).id }));
  });
});
