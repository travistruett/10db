import { HookHash, type HookReview, type ProjectId } from '@10db/contracts';
import {
  getAppSetting,
  setAppSetting,
  type DbReader,
  type Json,
  type WriteContext,
} from '@10db/db';
import { z } from 'zod';

const hookApprovalsSetting = (projectId: ProjectId): string => `trust.hook-approvals.${projectId}`;

/** What the builder approved, kept so Settings can name it after the repo's file changes. */
const ApprovedHook = z.object({ event: z.string(), matcher: z.string(), summary: z.string() });
export type ApprovedHook = z.infer<typeof ApprovedHook>;

const StoredHookApprovals = z.record(z.string().regex(/^[0-9a-f]{64}$/), ApprovedHook);

/**
 * The hooks the builder approved in a project, by hash. A stored value that is not the shape is no
 * approvals, the safe side, and `onInvalid` is told.
 */
export function hookApprovals(
  db: DbReader,
  projectId: ProjectId,
  onInvalid?: (stored: unknown) => void,
): ReadonlyMap<string, ApprovedHook> {
  const stored = getAppSetting(db, hookApprovalsSetting(projectId));
  if (stored === undefined) return new Map();
  const parsed = StoredHookApprovals.safeParse(stored);
  if (!parsed.success) {
    onInvalid?.(stored);
    return new Map();
  }
  return new Map(Object.entries(parsed.data));
}

/** Approves these exact hooks in the project, beside the ones approved before. */
export function approveHooks(
  ctx: WriteContext,
  projectId: ProjectId,
  reviews: readonly HookReview[],
): void {
  if (reviews.length === 0) return;
  const approvals: Record<string, Json> = Object.fromEntries(hookApprovals(ctx.tx, projectId));
  for (const review of reviews) {
    approvals[review.hash] = {
      event: review.event,
      matcher: review.matcher,
      summary: review.shown,
    };
  }
  setAppSetting(ctx, hookApprovalsSetting(projectId), approvals);
}

const hookAcknowledgementsSetting = (projectId: ProjectId): string =>
  `trust.hook-acknowledgements.${projectId}`;

const StoredHookAcknowledgements = z.array(HookHash);

/**
 * The hooks the builder was told can't run in the project's sandboxed sessions, by hash, so their card comes
 * back only for a hook that changed. A stored value that is not the shape is none, so the builder is told
 * again, and `onInvalid` is told.
 */
export function acknowledgedHooks(
  db: DbReader,
  projectId: ProjectId,
  onInvalid?: (stored: unknown) => void,
): ReadonlySet<string> {
  const stored = getAppSetting(db, hookAcknowledgementsSetting(projectId));
  if (stored === undefined) return new Set();
  const parsed = StoredHookAcknowledgements.safeParse(stored);
  if (!parsed.success) {
    onInvalid?.(stored);
    return new Set();
  }
  return new Set(parsed.data);
}

/** Records that the builder was told these exact hooks can't run, beside the ones recorded before. */
export function acknowledgeHooks(
  ctx: WriteContext,
  projectId: ProjectId,
  reviews: readonly HookReview[],
): void {
  if (reviews.length === 0) return;
  const told = new Set(acknowledgedHooks(ctx.tx, projectId));
  for (const review of reviews) told.add(review.hash);
  setAppSetting(ctx, hookAcknowledgementsSetting(projectId), [...told]);
}

/**
 * Takes one hook's approval back in the project, so its next sandboxed session leaves the hook out and asks
 * again. False when the hash is not approved there.
 */
export function revokeHook(ctx: WriteContext, projectId: ProjectId, hash: HookHash): boolean {
  const approved = hookApprovals(ctx.tx, projectId);
  if (!approved.has(hash)) return false;
  const kept: Record<string, Json> = Object.fromEntries(
    [...approved].filter(([key]) => key !== hash),
  );
  setAppSetting(ctx, hookApprovalsSetting(projectId), kept);
  return true;
}
