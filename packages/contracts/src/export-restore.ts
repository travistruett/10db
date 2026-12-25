import { z } from 'zod';
import { ProjectId } from './ids';

/** What an export file does not carry. The app and `10db-task export` both print it. */
export const EXPORT_LEAVES_OUT = [
  'Keychain secrets, such as API keys and tokens',
  'Claude and Codex sign-ins',
  'Worktrees, and any uncommitted or unpushed work in them',
  'Your repositories',
  'Attached files, pictures and project icons',
  'Agent conversation transcripts',
  'Review link addresses and keys, paired phones, and env values in harness settings: send each link and pair each phone again',
  "What a sign-in printed, the keys in a project's hooks, and the config of a server or hook a card asks about",
  'The Google Drive backup folder and how the last copy went',
] as const;

export const ExportInput = z.object({
  /** An existing folder, as an absolute path. */
  dir: z.string().min(1),
});
export type ExportInput = z.infer<typeof ExportInput>;

export const ExportResultDto = z.object({
  file: z.string(),
  leftOut: z.array(z.string()),
});
export type ExportResultDto = z.infer<typeof ExportResultDto>;

export const RestoreInput = z.object({
  /** The export file, as an absolute path. */
  file: z.string().min(1),
  /** Set once the builder has agreed to replace the data that is here. */
  replace: z.boolean().optional(),
});
export type RestoreInput = z.infer<typeof RestoreInput>;

export const RestoreOutcome = {
  /** 10db already has projects; nothing changed. */
  NeedsConfirmation: 'needs_confirmation',
  /** 10db is restarting into the restored data. */
  Restarting: 'restarting',
  /** The restore is ready and applies the next time 10db starts, which nothing here can do. */
  RestartNeeded: 'restart_needed',
} as const;
export type RestoreOutcome = (typeof RestoreOutcome)[keyof typeof RestoreOutcome];

export const RestoreResultDto = z.object({ outcome: z.enum(RestoreOutcome) });
export type RestoreResultDto = z.infer<typeof RestoreResultDto>;

/** A project whose repository is not at the path 10db has for it. */
export const MissingRepoDto = z.object({
  projectId: ProjectId,
  name: z.string(),
  repoPath: z.string(),
});
export type MissingRepoDto = z.infer<typeof MissingRepoDto>;

export const RepoPathInput = z.object({
  /** Where the project's repository is now, as an absolute path. */
  repoPath: z.string().min(1),
});
export type RepoPathInput = z.infer<typeof RepoPathInput>;
