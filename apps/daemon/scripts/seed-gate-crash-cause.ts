import { ProjectId } from '@10db/contracts';
import { createStore, openDatabase } from '@10db/db';
import { z } from 'zod';
import { attachToGateCrashCause, crashedFoldKey } from '../src/inbox';

/**
 * Seeds a project's gate-crash card the way the daemon builds it: two tasks whose gates crashed the same way,
 * each through the cause code that opens or joins the card. The rows are written straight into the database
 * file of a daemon that is idle; the daemon's sweep closes the card only after two passing gates.
 * Usage: seed-gate-crash-cause.ts <database> <json>
 */
const Seed = z.object({ projectId: ProjectId });

const [databasePath, json] = process.argv.slice(2);
if (!databasePath || !json) throw new Error('usage: seed-gate-crash-cause.ts <database> <json>');
const seed = Seed.parse(JSON.parse(json));
const store = createStore(openDatabase(databasePath));
const label = 'server conn crashed?';
store.write((ctx) => {
  attachToGateCrashCause(
    ctx,
    seed.projectId,
    { foldKey: crashedFoldKey('e2e-one'), line: `"Greet in the e2e": ${label}` },
    { open: true, crashLabel: label },
  );
  attachToGateCrashCause(
    ctx,
    seed.projectId,
    { foldKey: crashedFoldKey('e2e-two'), line: `"Wave in the e2e": ${label}` },
    { open: true, crashLabel: label },
  );
});
