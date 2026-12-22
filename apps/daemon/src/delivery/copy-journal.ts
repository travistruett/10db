import { CopyId, CopyName, ProjectId, ReviewLinkId } from '@10db/contracts';
import { getAppSetting, type DbReader } from '@10db/db';
import { z } from 'zod';
import { TRY_PREFIX } from './branch-name';

/**
 * What a copy the app runtime made needs to be torn down and removed, written before its worktree is made so a
 * daemon that dies part way leaves nothing behind. The runtime's sweep retires every one it finds at start-up,
 * except a ready share of a link that is still live.
 */
export const CopyJournal = z.object({
  copyId: CopyId,
  copyName: CopyName,
  projectId: ProjectId,
  branch: z.string().startsWith(TRY_PREFIX),
  path: z.string(),
  /** The commit the copy was cut at, so a moved ref can be told from a copy that is still current. */
  sha: z.string().nullable(),
  teardownCommand: z.string().nullable(),
  port: z.number().int(),
  /**
   * The review link the copy serves; null for a copy that is no share. `ready` once its app has come up, so a restarted daemon runs
   * the app in the same copy, with what the reviewers did in it, rather than cut another.
   */
  share: z
    .object({
      linkId: ReviewLinkId,
      generation: z.int().positive(),
      ready: z.boolean(),
    })
    .nullable()
    .default(null),
});
export type CopyJournal = z.infer<typeof CopyJournal>;

export const COPY_JOURNAL_PREFIX = 'app-copy:';

export const copyJournalKey = (copyId: CopyId): string => `${COPY_JOURNAL_PREFIX}${copyId}`;

/** The journal of a made copy; null when none is written or it does not parse. */
export function readCopyJournal(db: DbReader, copyId: CopyId): CopyJournal | null {
  const parsed = CopyJournal.safeParse(getAppSetting(db, copyJournalKey(copyId)));
  return parsed.success ? parsed.data : null;
}
