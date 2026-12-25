import { realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { CopyId, CopyName, ProjectId, ReviewLinkId } from '@10db/contracts';
import { getAppSetting, listAppSettings, type DbReader } from '@10db/db';
import { z } from 'zod';
import { TRY_PREFIX } from './branch-name';

/** A proof's journal says this while nothing is known of what stood before its copy. */
export const STANDING_UNKNOWN = 'unknown';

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
   * The review link the copy serves; null for a copy that is no share. `ready` once its app has come up, so a
   * restarted daemon runs the app in the same copy, with what the reviewers did in it, rather than cut another.
   */
  share: z
    .object({
      linkId: ReviewLinkId,
      generation: z.int().positive(),
      ready: z.boolean(),
    })
    .nullable()
    .default(null),
  /**
   * What stood before a proof's copy ran its first command: every container's id and every compose project's name,
   * lowercased. Unknown until it is read, and when it could not be; null for a copy whose teardown is not held to it.
   */
  standing: z
    .union([
      z.object({ containers: z.array(z.string()), projects: z.array(z.string()) }),
      z.literal(STANDING_UNKNOWN),
    ])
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

/** The review link's copy whose folder is `path`, a real path; null when no journal of a share names it. */
export function shareCopyAt(db: DbReader, path: string): CopyJournal | null {
  for (const { value } of listAppSettings(db, COPY_JOURNAL_PREFIX)) {
    const parsed = CopyJournal.safeParse(value);
    if (parsed.success && parsed.data.share !== null && isAt(parsed.data.path, path))
      return parsed.data;
  }
  return null;
}

/** Whether the journalled folder is `path`; before the folder is made, by the real path of the one it goes in. */
function isAt(journalled: string, path: string): boolean {
  if (journalled === path) return true;
  if (basename(journalled) !== basename(path)) return false;
  try {
    return join(realpathSync(dirname(journalled)), basename(journalled)) === path;
  } catch {
    return false;
  }
}
