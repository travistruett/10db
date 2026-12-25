import { InboxKind, ProjectId, QuestionCategory, Urgency } from '@10db/contracts';
import { insertInboxItem } from '@10db/db';
import { z } from 'zod';
import { openSeed } from './open-seed';

/**
 * Seeds three identical flags for the Inbox's end-to-end grouping check. The rows are written straight
 * into the database file of a daemon that is idle. Usage: seed-inbox-cards.ts <database> <json>
 */
const Seed = z.object({ projectId: ProjectId });

const { seed, store } = openSeed('seed-inbox-cards.ts', Seed);

store.write((ctx) => {
  for (let index = 0; index < 3; index += 1) {
    insertInboxItem(ctx, {
      projectId: seed.projectId,
      kind: InboxKind.Flag,
      title: 'Open card 0000 repeated',
      body: 'The same thing, again.',
      options: [],
      recommendation: null,
      category: QuestionCategory.Product,
      urgency: Urgency.Normal,
      detail: null,
      foldKey: null,
      targets: [],
    });
  }
});
