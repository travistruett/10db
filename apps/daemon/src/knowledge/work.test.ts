import { EventType, StepRole, WorkStage } from '@10db/contracts';
import {
  createTestStore,
  getWorkstream,
  insertTask,
  insertWorkstream,
  seedProject,
  patchProject,
} from '@10db/db';
import { expect, it } from 'vitest';
import { workOf } from './work';

it('knows a build by its areas and its commits, and a review by the commits alone', () => {
  const { store, close } = createTestStore();
  try {
    const project = seedProject(store);
    const id = store.write((ctx) => {
      patchProject(ctx, project.id, {
        areas: [
          { name: 'api', globs: ['apps/api/**', 'apps/shared/*.ts'] },
          { name: 'rest', globs: ['scripts/**'], catchAll: true },
        ],
      });
      const task = insertTask(ctx, project.id, {
        title: 'Page the list',
        description: 'Twenty at a time.',
        acceptanceCriteria: ['it pages'],
        areas: ['api', 'rest'],
      });
      return insertWorkstream(ctx, task.id, {
        first: { model: 'claude-sonnet-5-5', effort: 'medium' },
      }).id;
    }).value;
    const work = (role: StepRole) => workOf(store.db, getWorkstream(store.db, id), role);

    const areas = ['apps/api', 'apps/shared'];
    expect(work(StepRole.Review)).toMatchObject({ places: areas, settled: false });
    store.write((ctx) => {
      ctx.emit({
        type: EventType.CommitRecorded,
        entityType: 'workstream',
        entityId: id,
        data: { sha: 'a1', paths: ['./apps/web/list.tsx', 'apps//api/lists/'] },
      });
    });
    const committed = ['apps/web/list.tsx', 'apps/api/lists'];
    expect(work(StepRole.Implement)).toMatchObject({
      areas: ['api', 'rest'],
      places: [...areas, ...committed],
      settled: false,
      stages: [WorkStage.Building],
    });
    expect(work(StepRole.Review)).toMatchObject({
      places: committed,
      settled: true,
      stages: [WorkStage.Reviewing],
    });
  } finally {
    close();
  }
});
