import type { ReviewLinkId } from '@10db/contracts';
import { toReviewLinkDto, getReviewLink, type WriteContext } from '@10db/db';
import { CardTier, postNotice } from '../inbox';

/**
 * The one notice a link that turned Broken leaves on its project, in the write that broke it: no card,
 * keyed by the link so a second break says nothing more. The address is never in it.
 */
export function postBrokenNotice(ctx: WriteContext, id: ReviewLinkId, why: string): void {
  const link = getReviewLink(ctx.tx, id);
  if (link === null) return;
  const page = toReviewLinkDto(ctx.tx, link).pageLabel;
  const reason = why.trim().replace(/\.+$/, '');
  postNotice(ctx, {
    tier: CardTier.Notice,
    projectId: link.projectId,
    taskId: null,
    key: `review-link-broken:${id}`,
    tone: 'warning',
    line: `The review link for ${page} stopped`,
    body: `The review link for ${page} stopped: ${reason}. Start it over from the page's Share menu, with fresh data.`,
  });
}
