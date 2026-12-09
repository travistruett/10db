import { CopyId, CopyName, ProjectId } from '@10db/contracts';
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
        journal: { ...parsed.data, projectId: projectId.data, sha: null },
        legacyKey: key,
      });
    else delivery.logger.warn({ key }, 'a test copy journal could not be read and was left');
  }
  return found;
}

/**
 * Retires every copy a daemon that stopped part way left journalled: its containers are started so the
 * teardown can reach them, the teardown runs, and the copy and its journal go. A copy the runtime holds now is
 * not touched.
 */
export async function sweepJournals(input: {
  readonly delivery: DeliveryContext;
  readonly cutDeps: CutDeps;
  readonly signal: AbortSignal;
  readonly live: (copyId: CopyId) => boolean;
}): Promise<void> {
  const { delivery, cutDeps, signal } = input;
  for (const { journal, legacyKey } of journalled(delivery)) {
    if (signal.aborted) return;
    if (input.live(journal.copyId)) continue;
    try {
      const owner = { kind: 'copy', copyId: journal.copyId } as const;
      const result = await retireCut(cutDeps, journal, {
        tearDown: true,
        signal,
        parked: {
          forget: (ids) => forgetParked(delivery, owner, ids),
          wake: () => wakeCopyStack(delivery, owner, signal),
        },
      });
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
