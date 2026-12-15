import { mintId, ShapeOrigin } from '@10db/contracts';
import {
  createTestStore,
  insertPass,
  insertPlanSession,
  insertTask,
  listPlanConversations,
  seedProject,
  type Store,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PASS_IN_USE_MS, passesInUse } from './mid-session';

let store: Store;
let close: () => void;
const opened = new Date('2026-12-01T16:18:45Z');
beforeEach(() => ({ store, close } = createTestStore(() => opened)));
afterEach(() => {
  close();
});

describe('passesInUse', () => {
  it('holds an update for an open pass the builder used in the window, and not after it', () => {
    const project = seedProject(store);
    const task = store.write((ctx) =>
      insertTask(ctx, project.id, {
        title: 'Board: UI work',
        acceptanceCriteria: ['x'],
        areas: ['api'],
      }),
    ).value;
    store.write((ctx) =>
      insertPass(ctx, {
        id: mintId('Pass'),
        projectId: project.id,
        name: 'Board',
        pageCap: 4,
        returnBranch: 'main',
        startSha: 'a'.repeat(40),
        copyId: null,
        copyState: 'ready',
        teardownCommand: null,
        teardownSha: null,
        branch: '10db/board-abc123',
        baseBranch: 'main',
        repo: null,
        taskIds: [task.id],
      }),
    );

    expect(passesInUse(store.db, new Date(opened.getTime() + 2 * 60_000))).toBe(1);
    expect(passesInUse(store.db, new Date(opened.getTime() + PASS_IN_USE_MS + 1))).toBe(0);
  });
});

describe('plan conversations used by update status', () => {
  it('reads their ids and titles in one ordered query', () => {
    const project = seedProject(store);
    const plans = Array.from(
      { length: 40 },
      (_, index) =>
        store.write((ctx) =>
          insertPlanSession(ctx, {
            projectId: project.id,
            title: `Plan ${String(index)}`,
            origin: ShapeOrigin.App,
            tabPosition: null,
          }),
        ).value,
    );

    const prepare = vi.spyOn(store.db.$client, 'prepare');
    expect(listPlanConversations(store.db)).toEqual(
      plans.map(({ chat, shape }) => ({
        conversationId: chat.conversationId,
        shapeId: shape.id,
        title: shape.title,
      })),
    );
    expect(prepare).toHaveBeenCalledTimes(1);
    prepare.mockRestore();
  });
});
