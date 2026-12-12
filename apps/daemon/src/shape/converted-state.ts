import { TaskStatus, type ShapeId } from '@10db/contracts';
import {
  getGoal,
  getPrinciple,
  getTask,
  isSpentTask,
  latestWorkstreamOf,
  listShapeLinks,
  listShapeQuestions,
  type DbReader,
} from '@10db/db';
import { mergedTasks } from './task-merge';

// Shape spec §12. What a reopened conversation is told about the rows Convert made: each as the goal
// or task it became, with where it stands now. Read-only: the session may only propose a change for a
// task marked "not started", and a removal also for one marked "can be removed".

/** The line that introduces the converted-state lines in a note. */
const CONVERTED_HEADING =
  'Converted so far, read-only (propose a change only for a task marked "not started", and a removal only for one marked "not started" or "can be removed"):';

/** The converted-state lines under their heading, or null when nothing was converted. */
export function convertedStateNote(db: DbReader, shapeId: ShapeId): string | null {
  const lines = convertedStateLines(db, shapeId);
  return lines.length === 0 ? null : [CONVERTED_HEADING, ...lines].join('\n');
}

/** One line per row a conversation converted, in the order Convert made them. */
export function convertedStateLines(db: DbReader, shapeId: ShapeId): string[] {
  const questions = new Map(listShapeQuestions(db, shapeId).map((q) => [q.id, q]));
  return listShapeLinks(db, shapeId).map((link) => {
    if (link.goalId !== null) {
      const goal = getGoal(db, link.goalId);
      return `- ${link.key} → goal ${goal.id} "${goal.title}" — ${goal.state}`;
    }
    if (link.taskId !== null) {
      const task = getTask(db, link.taskId);
      const run = latestWorkstreamOf(db, task.id);
      const where =
        task.status !== TaskStatus.Open
          ? task.status
          : run === undefined
            ? 'not started'
<<<<<<< 5dc1b6373fc51332e9939fe3944cbc0cd74bbd52
            : `started (${run.state.toLowerCase()})`;
      // A task made from several has a line for each of its keys, which says they are one.
      const [merged] = mergedTasks(db, [task.id]);
      const from = merged === undefined ? '' : `, one task made from ${merged.keys.join(', ')}`;
      return `- ${link.key} → task ${task.id} "${task.title}" — ${where}${from}`;
||||||| 62b702a8c
            : `started (${run.state.toLowerCase()})`;
      return `- ${link.key} → task ${task.id} "${task.title}" — ${where}`;
=======
            : `started (${run.state.toLowerCase()})${isSpentTask(db, task.id) ? ', can be removed' : ''}`;
      return `- ${link.key} → task ${task.id} "${task.title}" — ${where}`;
>>>>>>> f4c3255af548051b2f34f78d0364331fc477a09f
    }
    if (link.principleId !== null) {
      const principle = getPrinciple(db, link.principleId);
      return `- ${link.key} → principle ${principle.id} "${principle.statement}" — ${principle.state}`;
    }
    if (link.questionId !== null) {
      const question = questions.get(link.questionId);
      return `- ${link.key} → question ${link.questionId} "${question?.text ?? ''}" for ${question?.forWho ?? ''} — stored, not sent`;
    }
    return `- ${link.key} → decision ${link.decisionId ?? ''}`;
  });
}
