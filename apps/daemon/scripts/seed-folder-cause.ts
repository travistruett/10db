import { ProjectId } from '@10db/contracts';
import { createStore, openDatabase } from '@10db/db';
import { z } from 'zod';
import { attachToProjectCause, SymptomKind } from '../src/inbox';

/**
 * Seeds a project's shared-folder card the way the daemon builds it: two tasks held on others' files and one
 * lane's request for a copy, each through the cause code that opens or joins the card. The rows are written
 * straight into the database file of a daemon that is idle; the daemon's cause sweep leaves the card alone
 * for an hour, longer than the check.
 * Usage: seed-folder-cause.ts <database> <json>
 */
const Seed = z.object({ projectId: ProjectId });

const [databasePath, json] = process.argv.slice(2);
if (!databasePath || !json) throw new Error('usage: seed-folder-cause.ts <database> <json>');
const seed = Seed.parse(JSON.parse(json));
const store = createStore(openDatabase(databasePath));
store.write((ctx) => {
  attachToProjectCause(
    ctx,
    seed.projectId,
    {
      kind: SymptomKind.GateHold,
      foldKey: 'gate-held:e2e-one',
      line: '"Greet in the e2e" waits for "Tidy the e2e"\'s files: greeting.ts',
    },
    { open: true },
  );
  attachToProjectCause(
    ctx,
    seed.projectId,
    {
      kind: SymptomKind.GateHold,
      foldKey: 'gate-held:e2e-two',
      line: '"Wave in the e2e" waits for fix task "Fix the e2e files": wave.ts',
    },
    { open: true },
  );
  attachToProjectCause(
    ctx,
    seed.projectId,
    {
      kind: SymptomKind.WorkspaceProposal,
      foldKey: 'workspace-ask:e2e-ask',
      line: '"Greet in the e2e": needs a pinned checkout to run the e2e suite',
    },
    { open: true },
  );
});
