import type { CopyId, ReviewLinkId } from '@10db/contracts';
import { listAppSettings } from '@10db/db';
import {
  COPY_JOURNAL_PREFIX,
  CopyJournal,
  forgetParked,
  wakeCopyStack,
  type DeliveryContext,
} from '../delivery';
import { retireCut, type CutDeps } from './copy-cut';
import { isKeptShare } from './share-copy';

function journalled(delivery: DeliveryContext): CopyJournal[] {
  const found: CopyJournal[] = [];
  for (const { key, value } of listAppSettings(delivery.state.db, COPY_JOURNAL_PREFIX)) {
    const parsed = CopyJournal.safeParse(value);
    if (parsed.success) found.push(parsed.data);
    else delivery.logger.warn({ key }, 'a copy journal could not be read and was left');
  }
  return found;
}

/** The journals of the copies cut for a review link's generation, by whichever daemon. */
export const shareJournals = (
  delivery: DeliveryContext,
  share: { readonly linkId: ReviewLinkId; readonly generation: number },
): CopyJournal[] =>
  journalled(delivery).filter(
    (journal) =>
      journal.share?.linkId === share.linkId && journal.share.generation === share.generation,
  );

/**
 * Retires a copy only its journal names: its containers are started so the teardown can reach them, the teardown
 * runs, and the copy and its journal go.
 */
export function retireJournalled(
  delivery: DeliveryContext,
  cutDeps: CutDeps,
  journal: CopyJournal,
  signal: AbortSignal,
): ReturnType<typeof retireCut> {
  const owner = { kind: 'copy', copyId: journal.copyId } as const;
  return retireCut(cutDeps, journal, {
    tearDown: true,
    signal,
    parked: {
      forget: (ids) => forgetParked(delivery, owner, ids),
      wake: () => wakeCopyStack(delivery, owner, signal),
    },
  });
}

/**
 * Retires every copy a daemon that stopped part way left journalled, except a live share's, which is run again
 * where it is. A copy the runtime holds now is not touched.
 */
export async function sweepJournals(input: {
  readonly delivery: DeliveryContext;
  readonly signal: AbortSignal;
  readonly live: (copyId: CopyId) => boolean;
  readonly retire: (journal: CopyJournal) => ReturnType<typeof retireCut>;
}): Promise<void> {
  const { delivery, signal } = input;
  for (const journal of journalled(delivery)) {
    if (signal.aborted) return;
    if (input.live(journal.copyId) || isKeptShare(delivery.state.db, journal)) continue;
    try {
      await input.retire(journal);
    } catch (error) {
      delivery.logger.warn(
        { copyId: journal.copyId, err: error instanceof Error ? error.message : String(error) },
        'a left copy was not removed',
      );
    }
  }
}
