import { Urgency, type ProjectId } from '@10db/contracts';
import { findOpenByFoldKey, type DbReader, type WriteContext } from '@10db/db';
import { CardTier, decidedByRule } from './card-tier';
import { fitTitle, nameIn } from './card-words';
import { storedBody } from './cause-detail';
import { flagCard, withdrawCard } from './service';

/** A project has one card for the harness choices its accounts no longer allow, so a repeat is the same card. */
const refusedPairCardKey = (projectId: ProjectId): string => `refused-pair:${projectId}`;

/**
 * Raises the card, in the caller's write, for a project whose stored account-and-harness choices a later
 * release refuses. It is a status card with no run behind it: the project keeps running on each account's
 * default harness, and the card says which choices that replaced.
 */
export function raiseRefusedPairCard(
  ctx: WriteContext,
  input: {
    readonly projectId: ProjectId;
    readonly projectName: string;
    /** One paragraph for each refused choice: the account, the stored harness, the rule's reason and what runs instead. */
    readonly lines: readonly string[];
  },
): void {
  const body = [
    ...input.lines,
    'Nothing is held: each runs on its account’s default harness until you pick another in Settings › This Project.',
  ].join('\n\n');
  const open = findOpenByFoldKey(ctx.tx, input.projectId, refusedPairCardKey(input.projectId));
  // An open card that already says this is left alone: a launch repeats the call.
  if (open?.body === storedBody(body)) return;
  flagCard(ctx, {
    projectId: input.projectId,
    workstreamId: null,
    tier: CardTier.Status,
    urgency: Urgency.Low,
    closesWhen: {
      by: 'withdrawn',
      when: 'no stored harness choice of the project is refused any more (reconcileRefusedPairs)',
    },
    decision: decidedByRule(),
    title: fitTitle(`${nameIn(input.projectName)}'s account no longer allows a harness choice`),
    body,
    foldKey: refusedPairCardKey(input.projectId),
    refresh: true,
  });
}

/** Whether the project has an open refused-pair card, so a reconcile with nothing refused can skip its write. */
export function hasRefusedPairCard(db: DbReader, projectId: ProjectId): boolean {
  return findOpenByFoldKey(db, projectId, refusedPairCardKey(projectId)) !== undefined;
}

/** Closes the project's refused-pair card, in the caller's write, once nothing it names is refused. */
export function withdrawRefusedPairCard(ctx: WriteContext, projectId: ProjectId): void {
  const open = findOpenByFoldKey(ctx.tx, projectId, refusedPairCardKey(projectId));
  if (open !== undefined) withdrawCard(ctx, open.id);
}
