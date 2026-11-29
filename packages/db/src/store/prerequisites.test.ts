import { InvalidError, type ProjectId } from '@10db/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addPrerequisite } from './prerequisites';
import type { Store } from './store';
import { dependencyWaits, getTask, iceboxColumnId, insertTask, moveTask } from './tasks';
import { createTestStore, seedProject } from './test-support';

let store: Store;
let close: () => void;
beforeEach(() => ({ store, close } = createTestStore()));
afterEach(() => {
  close();
});

function seedTask(projectId: ProjectId, title: string) {
  return store.write((ctx) =>
    insertTask(ctx, projectId, { title, acceptanceCriteria: ['x'], areas: ['api'] }),
  ).value;
}

describe('addPrerequisite', () => {
  it('makes the prerequisite a dependency and takes it out of the column it was parked in', () => {
    const project = seedProject(store);
    const task = seedTask(project.id, 'Blocked');
    const prerequisite = seedTask(project.id, 'Needed first');
    const icebox = iceboxColumnId(store.db, project.id);
    store.write((ctx) => moveTask(ctx, prerequisite.id, { to: icebox, after: null, before: null }));
    expect(getTask(store.db, prerequisite.id).boardColumnId).toBe(icebox);

    const { value } = store.write((ctx) => addPrerequisite(ctx, task.id, prerequisite.id));

    expect(value).toMatchObject({ added: true, waits: true });
    expect(getTask(store.db, prerequisite.id).boardColumnId).toBeNull();
    expect(getTask(store.db, task.id).dependsOn).toEqual([prerequisite.id]);
    expect(dependencyWaits(store.db, task.id).map((w) => w.taskId)).toEqual([prerequisite.id]);
  });

  it('answers again, adding nothing, when the task already depends on it', () => {
    const project = seedProject(store);
    const task = seedTask(project.id, 'Blocked');
    const prerequisite = seedTask(project.id, 'Needed first');
    store.write((ctx) => addPrerequisite(ctx, task.id, prerequisite.id));

    const { value } = store.write((ctx) => addPrerequisite(ctx, task.id, prerequisite.id));

    expect(value).toMatchObject({ added: false, waits: true });
    expect(getTask(store.db, task.id).dependsOn).toEqual([prerequisite.id]);
  });

  it('refuses a prerequisite that waits on the task, so no loop can form', () => {
    const project = seedProject(store);
    const task = seedTask(project.id, 'Blocked');
    const other = seedTask(project.id, 'Other');
    store.write((ctx) => addPrerequisite(ctx, other.id, task.id));

    expect(() => store.write((ctx) => addPrerequisite(ctx, task.id, other.id))).toThrow(
      InvalidError,
    );
    expect(getTask(store.db, task.id).dependsOn).toEqual([]);
  });
});
