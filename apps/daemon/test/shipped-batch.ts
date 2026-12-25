import type { BatchId, ProjectId } from '@10db/contracts';
import { insertBatch, transitionBatch } from '@10db/db';
import type { DeliveryHarness } from './delivery-harness';

/** A SHIPPED batch with a pull request, as shipping leaves one, without running git. */
export function shippedBatch(
  h: DeliveryHarness,
  {
    title,
    projectId = h.project.id,
    prUrl: given,
    autoMerge,
    ciFix,
  }: {
    readonly title: string;
    readonly projectId?: ProjectId;
    /** The pull request it ships to; a new one on its own branch unless given. */
    readonly prUrl?: string | undefined;
    readonly autoMerge?: boolean;
    readonly ciFix?: Parameters<typeof insertBatch>[1]['ciFix'];
  },
): { id: BatchId; prUrl: string } {
  const prUrl = given ?? h.gh.openPr(`10db/${title}`);
  const id = h.state.write((ctx) =>
    insertBatch(ctx, {
      projectId,
      title,
      baseBranch: 'main',
      worktreePath: `/tmp/wt/${title}`,
      ...(autoMerge === undefined ? {} : { autoMerge }),
      ...(ciFix === undefined ? {} : { ciFix }),
    }),
  ).id;
  for (const to of ['OPEN', 'SHIPPING'] as const)
    h.state.write((ctx) => transitionBatch(ctx, id, { to }));
  h.state.write((ctx) =>
    transitionBatch(ctx, id, {
      to: 'SHIPPED',
      patch: { repo: 'acme/widgets', prUrl, branch: `10db/${title}` },
    }),
  );
  return { id, prUrl };
}
