import { BuilderOwns, TaskId, Urgency } from '@10db/contracts';
import { createStore, getTask, openDatabase } from '@10db/db';
import { z } from 'zod';
import {
  BY_ANSWER,
  CardTier,
  decidedByBuilder,
  FAILED_CARD_KEY_PREFIX,
  flagCard,
  withdrawCard,
} from '../src/inbox';

/**
 * Leaves a task with a failed card that closed a moment ago, as a failure the builder already saw and settled
 * leaves it, so the task's next failure is the builder's at once and not held back for thirty minutes. The rows
 * are written straight into the database file of a daemon that is idle, for end-to-end journeys about the
 * builder answering a failure. Usage: seed-failed-history.ts <database> <json>
 */
const Seed = z.object({ taskId: TaskId });

const [databasePath, json] = process.argv.slice(2);
if (!databasePath || !json) throw new Error('usage: seed-failed-history.ts <database> <json>');
const seed = Seed.parse(JSON.parse(json));
const store = createStore(openDatabase(databasePath));
store.write((ctx) => {
  const task = getTask(ctx.tx, seed.taskId);
  const card = flagCard(ctx, {
    projectId: task.projectId,
    tier: CardTier.Ask,
    urgency: Urgency.High,
    closesWhen: BY_ANSWER,
    decision: decidedByBuilder(BuilderOwns.YourHands),
    workstreamId: null,
    title: `Task failed: ${task.title}`,
    body: 'An earlier failure the builder settled.',
    foldKey: `${FAILED_CARD_KEY_PREFIX}${seed.taskId}`,
    brief: {
      happened: 'It failed.',
      yours: 'Retrying is yours.',
      did: ['Stopped.'],
      ifLeft: 'Nothing.',
    },
  });
  withdrawCard(ctx, card.id);
});
