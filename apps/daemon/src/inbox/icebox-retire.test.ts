import {
  decidingRule,
  DecisionRule,
  InboxState,
  TaskFiledBy,
  TaskStatus,
  type ProjectDto,
  type TaskId,
} from '@10db/contracts';
import {
  applyTaskSizing,
  createTestStore,
  getTask,
  iceboxColumnId,
  insertBoardColumn,
  insertBuilderMessage,
  insertFollowUpTask,
  insertTask,
  insertTaskAttachment,
  insertTaskLink,
  listInbox,
  moveTask,
  pageActivity,
  patchProject,
  patchTask,
  seedProject,
  setCriterionMarks,
  setRuleAsking,
  setShortTitles,
  setTaskDependencies,
  type Store,
  type WriteContext,
} from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createEventBus, createStateStore, type StateStore } from '../events';
import { silentLogger } from '../log';
import { createActivityActions, type ActivityActions } from './activity-actions';
import { applyIceboxRetireAnswer, retireUntouchedFiled } from './icebox-retire';

const DAY = 24 * 60 * 60 * 1000;
let now = new Date('2026-12-01T03:00:00.000Z');
let store: Store;
let close: () => void;
let state: StateStore;
let project: ProjectDto;
let source: TaskId;
let actions: ActivityActions;

const later = (days: number): void => {
  now = new Date(now.getTime() + days * DAY);
};
const nightly = (): void => {
  retireUntouchedFiled({ state, logger: silentLogger });
};
const own = { title: 'Export invoices', areas: ['api'], acceptanceCriteria: ['It works'] };
/** A task 10db files by itself, after the writes 10db makes on every task it files. */
function filed(title: string, filedBy: TaskFiledBy | null = TaskFiledBy.FollowUp): TaskId {
  return state.write((ctx) => {
    const fields = { title, description: 'It fails.', acceptanceCriteria: ['It works'] };
    const { id } = insertFollowUpTask(ctx, source, fields, undefined, filedBy ?? undefined);
    applyTaskSizing(ctx, id, { fingerprint: 'f', kinds: [] });
    setShortTitles(ctx, project.id, [{ id, title, name: title.slice(0, 20) }]);
    setCriterionMarks(ctx, id, [], 'f');
    return id;
  });
}
const isOpen = (id: TaskId): boolean => getTask(store.db, id).status === TaskStatus.Open;
const rows = () =>
  pageActivity(store.db, { project: project.id, pageSize: 50 }).rows.filter(
    (row) => decidingRule(row.decision) === DecisionRule.IceboxRetired,
  );

beforeEach(() => {
  now = new Date('2026-12-01T03:00:00.000Z');
  ({ store, close } = createTestStore(() => now));
  state = createStateStore(store, createEventBus());
  project = seedProject(store);
  source = state.write((ctx) => insertTask(ctx, project.id, own)).id;
  actions = createActivityActions({
    state,
    moves: {
      moveProject: () => undefined,
      forgetClaimDeadlock: () => undefined,
      cancelSignInRepair: () => Promise.resolve(),
      restoreWorktree: () => Promise.resolve(),
      restoreProjectFields: () => Promise.resolve(),
    },
  });
});
afterEach(() => {
  close();
});

/** What a person, or work that matters to one, does to a task 10db filed: each keeps it for good. */
const TOUCHES: Readonly<Record<string, (ctx: WriteContext, id: TaskId) => void>> = {
  'edited it': (ctx, id) => patchTask(ctx, id, { description: 'It fails on Mondays.' }),
  'moved it within the Icebox': (ctx, id) => {
    moveTask(ctx, id, { to: iceboxColumnId(ctx.tx, project.id), after: null, before: null });
  },
  'moved it out of the Icebox': (ctx, id) => {
    moveTask(ctx, id, { to: null, after: null, before: null });
  },
  'moved it to a column of theirs': (ctx, id) => {
    const column = insertBoardColumn(ctx, project.id, { name: 'Someday' });
    moveTask(ctx, id, { to: column.id, after: null, before: null });
  },
  'wrote on it': (ctx, id) => insertBuilderMessage(ctx, id, { body: 'Look here', files: [] }),
  'attached a file': (ctx, id) =>
    insertTaskAttachment(ctx, id, {
      name: 'shot.png',
      mediaType: 'image/png',
      size: 1,
      sha256: 'a'.repeat(64),
      storedPath: '/tmp/shot.png',
      description: '',
    }),
  'linked a folder': (ctx, id) => insertTaskLink(ctx, id, '/tmp/notes'),
  'made a task wait on it': (ctx, id) => {
    setTaskDependencies(ctx, source, [id]);
  },
  'made it wait on a task': (ctx, id) => {
    setTaskDependencies(ctx, id, [source]);
  },
};

describe('the tasks 10db filed that nobody touched', () => {
  it('are retired after 14 days with one Activity row, and every other task stays', () => {
    const untouched = [filed('First'), filed('Second', TaskFiledBy.FlakyTest)];
    const kept = new Map<string, TaskId>([
      ['filed with a person asked', filed('Asked for', null)],
      [
        'filed by the builder into the Icebox',
        state.write((ctx) => {
          const icebox = iceboxColumnId(ctx.tx, project.id);
          return insertTask(ctx, project.id, own, undefined, undefined, icebox).id;
        }),
      ],
    ]);
    for (const [name, touch] of Object.entries(TOUCHES)) {
      const id = filed(name);
      state.write((ctx) => {
        touch(ctx, id);
      });
      kept.set(name, id);
    }
    // A split area renames the area on every task: 10db's own write, not a touch.
    state.write((ctx) =>
      patchProject(ctx, project.id, {
        areas: [
          { name: 'api-a', globs: ['src/api/a/**'] },
          { name: 'api-b', globs: ['src/api/**'] },
          { name: 'ui', globs: ['src/ui/**'] },
        ],
        areaSplits: [{ from: 'api', into: ['api-a', 'api-b'] }],
      }),
    );
    later(13);
    kept.set('filed a day short of the limit', filed('Young'));
    nightly();
    expect(untouched.every(isOpen)).toBe(true);
    expect(rows()).toEqual([]);

    later(1.5);
    nightly();
    expect(untouched.filter(isOpen)).toEqual([]);
    for (const [name, id] of kept) expect.soft(isOpen(id), name).toBe(true);
    const [row, ...others] = rows();
    expect(others).toEqual([]);
    expect(row?.line).toContain('Removed 2 tasks from the Icebox');
    expect(row?.body).toContain('- First\n- Second');
  });

  it('come back with Undo and are never retired again', async () => {
    const id = filed('First');
    later(15);
    nightly();
    expect(isOpen(id)).toBe(false);
    const seq = rows()[0]?.seq ?? 0;
    await actions.undo(seq);
    expect(getTask(store.db, id)).toMatchObject({
      status: TaskStatus.Open,
      boardColumnId: iceboxColumnId(store.db, project.id),
    });
    later(30);
    nightly();
    expect(isOpen(id)).toBe(true);
  });

  it('are asked about once the rule asks, and removed or kept as the answer says', () => {
    const ids = [filed('First'), filed('Second')];
    state.write((ctx) => {
      setRuleAsking(ctx, project.id, DecisionRule.IceboxRetired, true);
    });
    later(15);
    nightly();
    nightly();
    const cards = () => listInbox(store.db, { states: [InboxState.Open], projectId: project.id });
    const [card, ...others] = cards();
    if (card === undefined) throw new Error('no card');
    expect(others).toEqual([]);
    expect(ids.every(isOpen)).toBe(true);

    // Edited while the card waited: the answer no longer covers it.
    const [first, second] = ids;
    if (first === undefined || second === undefined) throw new Error('no tasks');
    state.write((ctx) => patchTask(ctx, first, { description: 'I want this one.' }));
    state.write((ctx) => {
      applyIceboxRetireAnswer(ctx, card, { choice: 'Remove Them' });
    });
    expect([first, second].map(isOpen)).toEqual([true, false]);

    const third = filed('Third');
    later(15);
    nightly();
    const [next] = cards();
    if (next === undefined) throw new Error('no second card');
    state.write((ctx) => {
      applyIceboxRetireAnswer(ctx, next, { choice: 'Keep Them' });
      setRuleAsking(ctx, project.id, DecisionRule.IceboxRetired, false);
    });
    nightly();
    expect(isOpen(third)).toBe(true);
  });
});
