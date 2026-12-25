import {
  ASSUMED_OPTION_DETAIL,
  InboxKind,
  ProjectId,
  QuestionCategory,
  Urgency,
  WorkstreamState,
} from '@10db/contracts';
import {
  insertAssumption,
  insertInboxItem,
  insertTask,
  insertWorkstream,
  transitionWorkstream,
} from '@10db/db';
import { z } from 'zod';
import { openSeed } from './open-seed';

/**
 * Seeds a running task and the question card its lane raised before going ahead on an option, with the
 * assumption recorded, for the end-to-end check of the "Keep" card and the change task an override files.
 * Usage: seed-assumed-question.ts <database> <json>
 */
const Seed = z.object({
  projectId: ProjectId,
  taskTitle: z.string().min(1),
  area: z.string().min(1),
  question: z.string().min(1),
  options: z.array(z.string().min(1)).min(2),
  assumed: z.string().min(1),
  undo: z.string().min(1),
  /** The run has landed, so an override files its change task; otherwise it is still running. */
  landed: z.boolean().optional(),
});

const { seed, store } = openSeed('seed-assumed-question.ts', Seed);

const task = store.write((ctx) =>
  insertTask(ctx, seed.projectId, {
    title: seed.taskTitle,
    acceptanceCriteria: ['an answer'],
    areas: [seed.area],
  }),
).value;
const workstream = store.write((ctx) =>
  insertWorkstream(ctx, task.id, { first: { model: 'seeded-model', effort: 'medium' } }),
).value;
for (const to of [
  WorkstreamState.Starting,
  WorkstreamState.Running,
  ...(seed.landed === true ? [WorkstreamState.Verifying, WorkstreamState.Done] : []),
] as const)
  store.write((ctx) => {
    transitionWorkstream(ctx, workstream.id, { to, fence: null, reason: 'seeded' });
  });
const card = store.write((ctx) =>
  insertInboxItem(ctx, {
    projectId: seed.projectId,
    kind: InboxKind.Question,
    title: seed.question,
    body: `This run went ahead assuming ${seed.assumed}. To undo: ${seed.undo}`,
    options: seed.options.map((label) => ({ label, description: '' })),
    recommendation: seed.assumed,
    category: QuestionCategory.Product,
    urgency: Urgency.Normal,
    detail: { [ASSUMED_OPTION_DETAIL]: seed.assumed },
    foldKey: null,
    targets: [{ workstreamId: workstream.id, sessionId: null }],
  }),
).value;
store.write((ctx) =>
  insertAssumption(ctx, {
    projectId: seed.projectId,
    taskId: task.id,
    workstreamId: workstream.id,
    category: QuestionCategory.Product,
    topic: null,
    question: seed.question,
    options: seed.options,
    assumed: seed.assumed,
    undo: seed.undo,
    inboxId: card.id,
  }),
);
