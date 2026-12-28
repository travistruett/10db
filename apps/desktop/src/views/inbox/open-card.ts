import { InboxListState, type InboxItemId } from '@10db/contracts';
import { useNavigate } from '@tanstack/react-router';
import { fetchRowOf } from '../../daemon/inbox-queries';
import { useDaemon } from '../../daemon/provider';
import { inboxRowOf, sentRow } from './inbox-row-item';
import { InboxTab, ON_CARD, rememberSelected } from './inbox-search';

/** The longest search the daemon takes. */
const SEARCH_CHARS = 200;

/**
 * Opens the Inbox at one card, wherever it is now: among what waits on the builder, out with someone else, or
 * resolved. The filters the Inbox was left with are dropped, so none hides it. Resolved grows without end and
 * loads by the page, so it is searched for the card's title, which brings an old card into the page it opens on.
 */
export function useOpenCard(): (card: {
  readonly cardId: InboxItemId;
  readonly title: string;
}) => Promise<void> {
  const { client } = useDaemon();
  const navigate = useNavigate();
  return async ({ cardId, title }) => {
    const open = await fetchRowOf(client, { state: InboxListState.Open }, cardId);
    if (open !== null) {
      rememberSelected(InboxTab.Decisions, inboxRowOf(open).key);
      await navigate({ to: '/inbox', search: {}, state: ON_CARD });
      return;
    }
    const sent = await fetchRowOf(client, { state: InboxListState.Waiting }, cardId);
    if (sent !== null) {
      rememberSelected(InboxTab.Decisions, sentRow(sent).key);
      await navigate({ to: '/inbox', search: {}, state: ON_CARD });
      return;
    }
    const resolved = await fetchRowOf(client, { state: InboxListState.Resolved }, cardId);
    if (resolved === null) {
      await navigate({ to: '/inbox', search: {} });
      return;
    }
    rememberSelected(InboxTab.Resolved, resolved.key);
    await navigate({
      to: '/inbox',
      search: { state: InboxTab.Resolved, q: title.trim().slice(0, SEARCH_CHARS) },
      state: ON_CARD,
    });
  };
}
