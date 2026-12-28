import { HookHash, type HookReview, type ProjectId } from '@10db/contracts';
import {
  getAppSetting,
  setAppSetting,
  SettingPrefix,
  type DbReader,
  type Json,
  type WriteContext,
} from '@10db/db';
import { z } from 'zod';

const hookApprovalsSetting = (projectId: ProjectId): string =>
  `${SettingPrefix.HookApprovals}${projectId}`;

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

/**
 * Approves these exact hooks in the project, beside the ones approved before. A hook kept off there stays
 * unapproved: only Ask Again clears a refusal, and no answer turns one into an approval.
 */
export function approveHooks(
  ctx: WriteContext,
  projectId: ProjectId,
  reviews: readonly HookReview[],
): void {
  const keptOff = keptOffHooks(ctx.tx, projectId);
  const approving = reviews.filter((review) => !keptOff.has(review.hash));
  if (approving.length === 0) return;
  const approvals: Record<string, Json> = Object.fromEntries(hookApprovals(ctx.tx, projectId));
  for (const review of approving) {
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

const hookRefusalsSetting = (projectId: ProjectId): string =>
  `${SettingPrefix.HookRefusals}${projectId}`;

/**
 * The hooks the builder chose to keep off in a project until they change, by hash, with what the card showed.
 * A kept-off hook never runs there, approved or not, and raises no card. A stored value that is not the shape
 * is no refusals, so the hooks are asked about again and never run unasked, and `onInvalid` is told.
 */
export function keptOffHooks(
  db: DbReader,
  projectId: ProjectId,
  onInvalid?: (stored: unknown) => void,
): ReadonlyMap<string, ApprovedHook> {
  const stored = getAppSetting(db, hookRefusalsSetting(projectId));
  if (stored === undefined) return new Map();
  const parsed = StoredHookApprovals.safeParse(stored);
  if (!parsed.success) {
    onInvalid?.(stored);
    return new Map();
  }
  return new Map(Object.entries(parsed.data));
}

/** Keeps these exact hooks off in the project until they change, beside the ones kept off before. */
export function keepHooksOff(
  ctx: WriteContext,
  projectId: ProjectId,
  reviews: readonly HookReview[],
): void {
  if (reviews.length === 0) return;
  const refusals: Record<string, Json> = Object.fromEntries(keptOffHooks(ctx.tx, projectId));
  for (const review of reviews) {
    refusals[review.hash] = {
      event: review.event,
      matcher: review.matcher,
      summary: review.shown,
    };
  }
  setAppSetting(ctx, hookRefusalsSetting(projectId), refusals);
}

/** What Ask Again did: cleared the refusal, found none, or refused while the hook is approved too. */
export const AskAgainOutcome = {
  Removed: 'removed',
  Missing: 'missing',
  Approved: 'approved',
} as const;
export type AskAgainOutcome = (typeof AskAgainOutcome)[keyof typeof AskAgainOutcome];

/**
 * Clears one hook's refusal in the project, so its next sandboxed session asks about it again; it approves
 * nothing. While the same hook is approved it clears nothing, since the approval would then run it unasked:
 * the approval is removed first.
 */
export function askAgainHook(
  ctx: WriteContext,
  projectId: ProjectId,
  hash: HookHash,
): AskAgainOutcome {
  const refused = keptOffHooks(ctx.tx, projectId);
  if (!refused.has(hash)) return AskAgainOutcome.Missing;
  if (hookApprovals(ctx.tx, projectId).has(hash)) return AskAgainOutcome.Approved;
  const kept: Record<string, Json> = Object.fromEntries(
    [...refused].filter(([key]) => key !== hash),
  );
  setAppSetting(ctx, hookRefusalsSetting(projectId), kept);
  return AskAgainOutcome.Removed;
}
