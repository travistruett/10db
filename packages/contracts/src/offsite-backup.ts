import { z } from 'zod';

/** How the last copy of the nightly backup to the builder's folder went. */
export const OffsiteCopyResult = z.object({
  at: z.iso.datetime(),
  ok: z.boolean(),
  /** What went wrong, or a note on a copy that landed (no notes folder to copy, say); null when there is none. */
  message: z.string().nullable(),
  /** The database copy written there; null when none was. */
  database: z.string().nullable(),
});
export type OffsiteCopyResult = z.infer<typeof OffsiteCopyResult>;

/** A Google Drive folder found on this Mac, offered as a place to copy backups to. */
export const OffsiteFolderOption = z.object({
  path: z.string(),
  /** The Google account the folder syncs to. */
  label: z.string(),
});
export type OffsiteFolderOption = z.infer<typeof OffsiteFolderOption>;

export const OffsiteBackupStatus = z.object({
  /** The folder the nightly backup is copied to; null when copying is off. */
  folder: z.string().nullable(),
  found: z.array(OffsiteFolderOption),
  /** The notes folder copied beside the database. */
  notesFolder: z.string(),
  last: OffsiteCopyResult.nullable(),
});
export type OffsiteBackupStatus = z.infer<typeof OffsiteBackupStatus>;

/** A folder to copy the nightly backup to, or null to stop copying. */
export const OffsiteBackupInput = z.object({ folder: z.string().min(1).nullable() });
export type OffsiteBackupInput = z.infer<typeof OffsiteBackupInput>;
