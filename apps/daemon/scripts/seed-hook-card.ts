import { ProjectId, Provider } from '@10db/contracts';
import { createStore, openDatabase } from '@10db/db';
import { z } from 'zod';
import { createEventBus, createStateStore } from '../src/events';
import { createInboxService } from '../src/inbox';
import { projectHooksForSession } from '../src/session-setup';
import { readProjectHooks } from '../src/sessions';

/**
 * Does what a sandboxed Claude session's start does with the hooks its checkout's `.claude/settings.json`
 * declares: the project's hook card is raised, rewritten or left alone by the same rule. The e2e daemon runs no
 * sandbox, so no session of its own raises the card; the rows are written straight into the database file of a
 * daemon that is idle. Usage: seed-hook-card.ts <database> <json>
 */
const Seed = z.object({ projectId: ProjectId, checkout: z.string().min(1) });

const [databasePath, json] = process.argv.slice(2);
if (!databasePath || !json) throw new Error('usage: seed-hook-card.ts <database> <json>');
const seed = Seed.parse(JSON.parse(json));
// A session starts whatever the file holds; a seed that would raise nothing is a broken fixture, so it says so.
const read = readProjectHooks(seed.checkout);
if (read.problem !== null) throw new Error(read.problem);
if (read.hooks.length === 0) throw new Error('the checkout declares no hooks');
const store = createStore(openDatabase(databasePath));
projectHooksForSession({
  db: store.db,
  inbox: createInboxService({
    state: createStateStore(store, createEventBus()),
    onParkedAnswer: () => undefined,
  }),
  projectId: seed.projectId,
  checkout: seed.checkout,
  harness: Provider.Claude,
});
