import { mintId, PicturesNeed, TaskStatus, type TaskId } from '@10db/contracts';
import {
  createTestStore,
  insertTask,
  seedProject,
  setAppSetting,
  setTaskStatus,
  type Store,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { picturesNeedKey, readTaskPicturesNeed, sweepPicturesNeeds } from './judge-pictures';

let store: Store;
let close: () => void;

beforeEach(() => {
  ({ store, close } = createTestStore());
});
afterEach(() => {
  close();
});

describe('sweepPicturesNeeds', () => {
  const keep = (taskId: TaskId): void => {
    store.write((ctx) => {
      setAppSetting(ctx, picturesNeedKey(taskId), {
        need: PicturesNeed.Pictures,
        callId: mintId('JudgeCall'),
        at: ctx.now,
      });
    });
  };

  it('removes the answers of done, cancelled and gone tasks and keeps an open task’s', () => {
    const project = seedProject(store);
    const make = (title: string): TaskId =>
      store.write((ctx) =>
        insertTask(ctx, project.id, {
          title,
          description: '',
          acceptanceCriteria: ['it works'],
          areas: ['ui'],
        }),
      ).value.id;
    const open = make('open');
    const done = make('done');
    const cancelled = make('cancelled');
    const gone = mintId('Task');
    store.write((ctx) => {
      setTaskStatus(ctx, done, TaskStatus.Done);
      setTaskStatus(ctx, cancelled, TaskStatus.Cancelled);
    });
    for (const id of [open, done, cancelled, gone]) keep(id);

    expect(store.write(sweepPicturesNeeds).value).toBe(3);

    expect(readTaskPicturesNeed(store.db, open)).toBe(PicturesNeed.Pictures);
    for (const id of [done, cancelled, gone]) expect(readTaskPicturesNeed(store.db, id)).toBeNull();
  });
});
