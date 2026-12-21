import { listBatches } from '@10db/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDeliveryHarness, type DeliveryHarness } from '../../test/delivery-harness';
import { CARD_TITLE_LIMIT } from '../inbox';
import { shipCards, startCards, worktreeCards } from './cards';

let h: DeliveryHarness;
beforeEach(() => {
  h = createDeliveryHarness({}, { trigger: false });
});
afterEach(() => {
  h.close();
});

// Value: protects=the plain titles of the start-refused and could-not-ship cards stay short and name no task,
// branch or deep path (the Inbox row names the work); fails_when=a card's title again holds a task or batch
// title, a long path, or runs past the title limit; why_new=these cards are the ones a builder answers to keep
// delivery going (core: git pushes and merges); no_claim=that each title reads well.
describe('the titles of the start and ship cards', () => {
  it('stay short and never hold the work, a branch or a deep path', () => {
    const task = h.addTask('Unmistakable task title', { areas: ['api'] });
    h.starter.startBatch(h.project.id, { title: 'Unmistakable batch title', taskIds: [task.id] });
    const [batch] = listBatches(h.store.db);
    if (batch === undefined) throw new Error('no batch was cut');
    const deep = '/Users/someone/Projects/deep/path/to/file.ts';
    const failure = new Error(`${deep} exploded`);
    const titles = [
      startCards.lanesRunning(h.project, 2).title,
      startCards.dirtyCheckout(h.project, [deep]).title,
      startCards.noOrigin(h.project).title,
      startCards.fetchFailed(batch.baseBranch, failure).title,
      startCards.branchMissing(batch.baseBranch).title,
      startCards.repoUnknown(h.project).title,
      startCards.notStarted(failure).title,
      startCards.notJoined(batch, failure).title,
      startCards.joinInterrupted(batch).title,
      startCards.cutInterrupted(batch).title,
      worktreeCards.pathExists(batch, deep).title,
      worktreeCards.seedFailed(batch, failure).title,
      shipCards.dirtyCheckout(batch, [deep]).card.title,
      shipCards.baseMarkers(batch, [deep]).card.title,
      shipCards.baseConflict(batch, [deep], 'conflict').card.title,
      shipCards.migrationsLost(batch, { note: deep }).card.title,
      shipCards.installBroken(batch, deep).card.title,
      shipCards.pushRejected(batch, deep).card.title,
      shipCards.pushDeclined(batch, deep).card.title,
      shipCards.pushServerError(batch, deep, 3).card.title,
      shipCards.pushTimedOut(batch, 60_000).card.title,
      shipCards.network(batch, 'push', failure).card.title,
    ];
    for (const title of titles) {
      expect(title.length).toBeLessThanOrEqual(CARD_TITLE_LIMIT);
      expect(title).not.toMatch(/Unmistakable|deep|\/|gate|lane|checkout|sandbox/i);
      expect(title).not.toContain(batch.branch);
    }
  });
});
