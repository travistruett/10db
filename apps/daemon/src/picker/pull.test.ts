import {
  BoardStatus,
  mintId,
  TaskStatus,
  WorkspaceMode,
  type PassId,
  type TaskId,
} from '@10db/contracts';
import { describe, expect, it } from 'vitest';
import { pickCandidates, type PickInput } from './pick';
import { nextToPull } from './pull';

type Row = PickInput['tasks'][number] & {
  passId?: PassId | null;
  workspaceMode: WorkspaceMode;
  criteriaOwed?: true;
};

let order = 0;
function row(title: string, patch: Partial<Row> = {}): Row {
  order += 1;
  return {
    id: mintId('Task'),
    title,
    areas: [],
    dependsOn: [],
    status: TaskStatus.Open,
    boardStatus: BoardStatus.Ready,
    boardOrder: order,
    workstreamId: null,
    boardColumnId: null,
    workspaceMode: WorkspaceMode.Worktree,
    ...patch,
  };
}

function pulls(
  tasks: readonly Row[],
  options: {
    held?: ReadonlyMap<string, string>;
    ruledOut?: ReadonlyMap<TaskId, string>;
    passOver?: ReadonlySet<TaskId>;
  } = {},
): string | undefined {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const picks = pickCandidates({
    tasks,
    held: options.held ?? new Map<string, string>(),
    hazards: new Set(),
    ruledOut: options.ruledOut ?? new Map<TaskId, string>(),
    size: 0,
  });
  const candidates = picks.flatMap(({ taskId, conflict }) => {
    const task = byId.get(taskId);
    return task ? [{ task, conflict }] : [];
  });
  return nextToPull(candidates, (id) => options.passOver?.has(id) === true)?.task.title;
}

describe('the lane pull', () => {
  it('takes the top of the Board, not the task that unblocks the most', () => {
    const top = row('top', { boardOrder: 0 });
    const unblocker = row('unblocker');
    const waiting = row('waiting', {
      dependsOn: [unblocker.id],
      boardStatus: BoardStatus.Backlog,
    });
    expect(pulls([unblocker, top, waiting])).toBe('top');
  });

  it('passes over what it must not start and takes the next', () => {
    const icebox = row('icebox', { boardColumnId: mintId('BoardColumn') });
    const backlog = row('backlog', { boardStatus: BoardStatus.Backlog });
    const ran = row('ran before', { workstreamId: mintId('Workstream') });
    const inPass = row('in a pass', { passId: mintId('Pass') });
    const inFolder = row('in your folder', { workspaceMode: WorkspaceMode.Shared });
    const unsaid = row('no criteria yet', { criteriaOwed: true });
    const clashes = row('clashes', { areas: ['db'] });
    const noPlan = row('no plan');
    const waiting = row('sizing owed or already tried');
    const next = row('next');
    expect(
      pulls([icebox, backlog, ran, inPass, inFolder, unsaid, clashes, noPlan, waiting, next], {
        held: new Map([['db', 'running work']]),
        ruledOut: new Map([[noPlan.id, 'No plan']]),
        passOver: new Set([waiting.id]),
      }),
    ).toBe('next');
  });

  it('has nothing to take when every task is passed over', () => {
    expect(pulls([row('parked', { boardStatus: BoardStatus.Backlog })])).toBeUndefined();
  });
});
