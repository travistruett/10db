import { ProjectId } from '@10db/contracts';
import { createStore, openDatabase } from '@10db/db';
import { z } from 'zod';
import { BY_ANSWER, flagCard } from '../src/inbox';
import { stallCard } from '../src/stalls/card';
import { StallAction, StallKind } from '../src/stalls/rules';

/**
 * Seeds the Stuck card of a queued run's stall, as the stall sweep raises it, for the Inbox's end-to-end
 * check: a status, which the builder's Open never lists and Activity does. The row is written straight into
 * the database file of a daemon that is idle. It closes by an answer, not by `stall_cleared`: the daemon's
 * own stall sweep finds no stall for the seeded key and would close it before the check reads it.
 * Usage: seed-status-card.ts <database> <json>
 */
const Seed = z.object({ projectId: ProjectId, title: z.string().min(1) });

const [databasePath, json] = process.argv.slice(2);
if (!databasePath || !json) throw new Error('usage: seed-status-card.ts <database> <json>');
const seed = Seed.parse(JSON.parse(json));
const store = createStore(openDatabase(databasePath));
store.write((ctx) => {
  const card = stallCard(
    {
      key: `stuck:run:e2e-${seed.title}`,
      kind: StallKind.Queued,
      projectId: seed.projectId,
      workstreamId: null,
      batchId: null,
      title: seed.title,
      reason: 'It is waiting for a lane and none has opened.',
      since: new Date(Date.now() - 5 * 60_000).toISOString(),
      fingerprint: seed.title,
      actions: [StallAction.KeepWaiting],
      dependencyRunId: null,
      waitingRunIds: [],
    },
    false,
  );
  flagCard(ctx, { ...card, closesWhen: BY_ANSWER });
});
