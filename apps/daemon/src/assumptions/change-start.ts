import { TaskMessageKind, WorkstreamState, type TaskId } from '@10db/contracts';
import {
  getTask,
  getWorkstreamRow,
  insertSystemNotice,
  listTaskThread,
  patchTask,
  unstartedChangeTasks,
} from '@10db/db';
import {
  followUpStart,
  sourceStateOf,
  type FollowUpStarts,
  type SkipFollowUpDeps,
} from '../delivery';
import { fileEndedOverrides } from './answer';

// A change task an overriding answer filed starts where its source lets it, as a follow-up of Run
// these now does: in the source's open batch, from the base, or after its pull request lands.

/** Starts each unstarted change task whose source lets it; one that waits is looked at on the next pass. */
export function startPendingChangeTasks(deps: SkipFollowUpDeps): void {
  const db = deps.state.db;
  // An override whose run ended untold files its change task first, so it starts in this pass.
  deps.state.write((ctx) => fileEndedOverrides(ctx));
  for (const change of unstartedChangeTasks(db)) {
    const taskId = change.changeTaskId;
    if (taskId === null) continue;
    try {
      const source = getWorkstreamRow(db, change.workstreamId);
      // A failed source's batch is not joined: the task depends on the source and starts from the base.
      // Nor is the batch of a source that depends on the task, a prerequisite the answer filed: joining it,
      // or waiting for the source to land, would wait for ever.
      const start =
        source.state === WorkstreamState.Failed ||
        getTask(db, change.taskId).dependsOn.includes(taskId)
          ? ({ kind: 'base', note: null } as const)
          : followUpStart(sourceStateOf(db, change.workstreamId));
      if (start.kind === 'wait') {
        if (start.reason !== null) sayWhyItWaits(deps, taskId, start.reason);
        continue;
      }
      const task = getTask(db, taskId);
      const note = start.kind === 'base' ? start.note : null;
      // The note is read by the run, so it is written before the start and taken back if the start fails.
      if (note !== null)
        deps.state.write((ctx) =>
          patchTask(ctx, task.id, { description: `${task.description}\n\n${note}` }),
        );
      try {
        startFrom(deps.starts, task.projectId, task.id, start.kind, source.batchId);
      } catch (error) {
        if (note !== null)
          deps.state.write((ctx) => patchTask(ctx, task.id, { description: task.description }));
        throw error;
      }
    } catch (error) {
      deps.log.warn(
        { taskId, err: error instanceof Error ? error.message : String(error) },
        'a change task could not start',
      );
    }
  }
}

function startFrom(
  starts: FollowUpStarts,
  projectId: Parameters<FollowUpStarts['join']>[0],
  taskId: TaskId,
  kind: 'join' | 'base',
  batchId: Parameters<FollowUpStarts['join']>[2] | null,
): void {
  if (kind === 'join' && batchId !== null) starts.join(projectId, taskId, batchId);
  else starts.base(taskId);
}

/** Tells the change task why it waits, once: a pass again with the same reason writes nothing. */
function sayWhyItWaits(deps: SkipFollowUpDeps, taskId: TaskId, reason: string): void {
  deps.state.write((ctx) => {
    const said = listTaskThread(ctx.tx, taskId).findLast((m) => m.kind === TaskMessageKind.Notice);
    if (said?.body !== reason) insertSystemNotice(ctx, taskId, reason);
  });
}
