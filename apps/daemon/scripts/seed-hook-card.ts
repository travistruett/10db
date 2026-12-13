import { ProjectId } from '@10db/contracts';
import { createStore, openDatabase } from '@10db/db';
import { z } from 'zod';
import { flagCard, hookApprovalCard } from '../src/inbox';
import { readProjectHooks } from '../src/sessions';

/**
 * Seeds a project's hook approval card for the hooks its checkout's `.claude/settings.json` declares, as a
 * sandboxed session raises it. The e2e daemon runs no sandbox, so no session of its own raises the card; the
 * row is written straight into the database file of a daemon that is idle. Usage: seed-hook-card.ts <database> <json>
 */
const Seed = z.object({ projectId: ProjectId, checkout: z.string().min(1) });

const [databasePath, json] = process.argv.slice(2);
if (!databasePath || !json) throw new Error('usage: seed-hook-card.ts <database> <json>');
const seed = Seed.parse(JSON.parse(json));
const read = readProjectHooks(seed.checkout);
if (read.problem !== null) throw new Error(read.problem);
const reviews = read.hooks.map((hook) => hook.review);
const pending = reviews.filter((review) => !review.owned);
if (pending.length === 0) throw new Error('the checkout declares no hook a session can run');
const store = createStore(openDatabase(databasePath));
store.write((ctx) =>
  flagCard(
    ctx,
    hookApprovalCard(
      seed.projectId,
      pending,
      reviews.filter((review) => review.owned),
    ),
  ),
);
