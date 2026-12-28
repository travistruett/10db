import { ChatToolName, InboxKind, QuestionCategory, Urgency } from '@10db/contracts';
import { createTestStore, getTask, insertInboxItem } from '@10db/db';
import { afterEach, describe, expect, it } from 'vitest';
import { seedWorkstream } from '../../test/fixtures';
import { createEventBus, createStateStore } from '../events';
import { createChatTools, type ChatToolsDeps } from './tools';

let close: () => void = () => undefined;
afterEach(() => {
  close();
});

describe("a chat's get_task and get_inbox_card", () => {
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
