import { z } from 'zod';

/** What 10db's cleanup removed. */
export const CleanupKind = {
  /** A finished or dropped batch's worktree folder. */
  Worktree: 'worktree',
  /** A 10db branch on origin whose pull request merged or closed. */
  PushedBranch: 'pushed_branch',
  /** A database backup an install of 10db pruned. */
  Backup: 'backup',
} as const;
export type CleanupKind = (typeof CleanupKind)[keyof typeof CleanupKind];

/** One thing cleanup removed. */
export const CleanupItem = z.object({
  kind: z.enum(CleanupKind),
  /** The folder's or backup's path, or the branch's name. */
  name: z.string(),
  /** The space it took on this Mac; null for a branch on origin, or a folder that was not measured. */
  bytes: z.number().int().nonnegative().nullable(),
  at: z.iso.datetime(),
});
export type CleanupItem = z.infer<typeof CleanupItem>;

/** The newest items a report keeps. */
export const CLEANUP_RECENT_LIMIT = 50;

/**
 * What the first cleanup removed: the leftovers found when 10db began cleaning up, which is the
 * update that brought it. It takes in everything counted until a sweep first finishes looking, and
 * the removals that sweep queued, whenever they end.
 */
export const CleanupFirstSweep = z.object({
  /** When the sweep finished looking; null until one has. */
  finishedAt: z.iso.datetime().nullable(),
  /** The space its removals freed, in bytes. */
  bytesFreed: z.number().int().nonnegative(),
  /** How many folders, branches and backups it removed. */
  removedCount: z.number().int().nonnegative(),
});
export type CleanupFirstSweep = z.infer<typeof CleanupFirstSweep>;

const NO_FIRST_SWEEP: CleanupFirstSweep = { finishedAt: null, bytesFreed: 0, removedCount: 0 };

/** Settings › Capacity › Cleanup: what the cleanup of finished work removed since it began counting. */
export const CleanupReport = z.object({
  /** The first cleanup's share of the totals below; a report stored without one reads as not yet run. */
  firstSweep: CleanupFirstSweep.default(NO_FIRST_SWEEP),
  /** The space freed by every removal counted, in bytes. */
  bytesFreed: z.number().int().nonnegative(),
  /** How many folders, branches and backups were removed. */
  removedCount: z.number().int().nonnegative(),
  /** When cleanup last looked; null before its first look. */
  lastSweptAt: z.iso.datetime().nullable(),
  /** The worktree folders still held after the last look, by a running lane, an open pull request or card, or kept work. */
  held: z.number().int().nonnegative(),
  /** The newest removals first, at most `CLEANUP_RECENT_LIMIT`. */
  recent: z.array(CleanupItem).max(CLEANUP_RECENT_LIMIT),
});
export type CleanupReport = z.infer<typeof CleanupReport>;

export const EMPTY_CLEANUP_REPORT: CleanupReport = {
  firstSweep: NO_FIRST_SWEEP,
  bytesFreed: 0,
  removedCount: 0,
  lastSweptAt: null,
  held: 0,
  recent: [],
};
