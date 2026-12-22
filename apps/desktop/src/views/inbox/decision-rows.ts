import { InboxListState } from '@10db/contracts';
import { useInboxRows, type InboxList } from '../../daemon/inbox-queries';
import { sentRow, type OpenRow } from './inbox-row-item';
import { useOpenRows } from './open-rows';

/**
 * The rows of Decisions: what waits on the builder, then the questions out with someone else, which are the
 * builder's too but wait on a reply. The sent ones follow the last page of the others, so they never stand between
 * two decisions, and no count holds them.
 */
export function useDecisionRows(list: InboxList) {
  const open = useOpenRows(list);
  const sent = useInboxRows({ ...list, state: InboxListState.Waiting });
  const { page } = open;
  const rows: OpenRow[] = page.hasMore ? open.rows : [...open.rows, ...sent.rows.map(sentRow)];
  return {
    rows,
    page: {
      isPending: page.isPending || sent.isPending,
      isPlaceholder: page.isPlaceholder || sent.isPlaceholder,
      hasMore: page.hasMore || sent.hasMore,
      loadingMore: page.loadingMore || sent.loadingMore,
      loadMore: page.hasMore ? page.loadMore : sent.loadMore,
      moreError: page.moreError ?? sent.moreError,
      error: page.error ?? sent.error,
    },
  };
}
