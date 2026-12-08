import { ProjectId } from '@10db/contracts';
import { createStore, openDatabase } from '@10db/db';
import { z } from 'zod';
import { flagCard } from '../src/inbox';
import { gatekeeperFlag } from '../src/load';

/**
 * Seeds the Gatekeeper suggestion card as the load monitor raises it, for the Inbox's end-to-end check: the
 * e2e daemon runs with its monitors off, so no overload raises it. The row is written straight into the
 * database file of a daemon that is idle.
 * Usage: seed-gatekeeper-card.ts <database> <json>
 */
const Seed = z.object({ projectId: ProjectId });

const [databasePath, json] = process.argv.slice(2);
if (!databasePath || !json) throw new Error('usage: seed-gatekeeper-card.ts <database> <json>');
const seed = Seed.parse(JSON.parse(json));
const store = createStore(openDatabase(databasePath));
store.write((ctx) => {
  flagCard(ctx, gatekeeperFlag(seed.projectId, 25));
});
