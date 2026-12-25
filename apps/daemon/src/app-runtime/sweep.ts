import { CopyId, CopyName, ProjectId, type ReviewLinkId } from '@10db/contracts';
import { deleteAppSetting, listAppSettings } from '@10db/db';
import { z } from 'zod';
import {
  COPY_JOURNAL_PREFIX,
  CopyJournal,
  TRY_PREFIX,
  forgetParked,
  wakeCopyStack,
  type DeliveryContext,
} from '../delivery';
import { retireCut, type CutDeps } from './copy-cut';
import { isKeptShare } from './share-copy';

/** The command test's own journal, one per project, before the runtime made copies. */
const LEGACY_PREFIX = 'try-copy:';
const LegacyJournal = z.object({
  copyId: CopyId,
  copyName: CopyName,
  branch: z.string().startsWith(TRY_PREFIX),
  path: z.string(),
  teardownCommand: z.string().nullable(),
  port: z.number().int(),
});

interface Left {
  readonly journal: CopyJournal;
  /** The legacy key that also goes once the copy has, if the journal came from one. */
  readonly legacyKey: string | null;
}

function journalled(delivery: DeliveryContext): Left[] {
  const found: Left[] = [];
  for (const { key, value } of listAppSettings(delivery.state.db, COPY_JOURNAL_PREFIX)) {
    const parsed = CopyJournal.safeParse(value);
    if (parsed.success) found.push({ journal: parsed.data, legacyKey: null });
    else delivery.logger.warn({ key }, 'a copy journal could not be read and was left');
  }
  for (const { key, value } of listAppSettings(delivery.state.db, LEGACY_PREFIX)) {
    const projectId = ProjectId.safeParse(key.slice(LEGACY_PREFIX.length));
    const parsed = LegacyJournal.safeParse(value);
    if (projectId.success && parsed.success)
      found.push({
        journal: {
          ...parsed.data,
          projectId: projectId.data,
          sha: null,
          share: null,
          standing: null,
        },
        legacyKey: key,
      });
    else delivery.logger.warn({ key }, 'a test copy journal could not be read and was left');
  }
  return found;
}

/** The journals of the copies cut for a review link's generation, by whichever daemon. */
export const shareJournals = (
  delivery: DeliveryContext,
  share: { readonly linkId: ReviewLinkId; readonly generation: number },
): CopyJournal[] =>
  journalled(delivery)
    .map(({ journal }) => journal)
    .filter(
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
  for (const { journal, legacyKey } of journalled(delivery)) {
    if (signal.aborted) return;
    if (input.live(journal.copyId) || isKeptShare(delivery.state.db, journal)) continue;
    try {
      const result = await input.retire(journal);
      if (result === 'removed' && legacyKey !== null)
        delivery.state.write((w) => {
          deleteAppSetting(w, legacyKey);
        });
    } catch (error) {
      delivery.logger.warn(
        { copyId: journal.copyId, err: error instanceof Error ? error.message : String(error) },
        'a left copy was not removed',
      );
    }
  }
}
