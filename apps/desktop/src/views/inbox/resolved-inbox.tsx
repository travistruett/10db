import { InboxListState } from '@10db/contracts';
import { Alert, Stack } from '@mantine/core';
import { createPortal } from 'react-dom';
import { useInboxRows } from '../../daemon/inbox-queries';
import { useFrameSlots } from '../../shell/frame-slots';
import { useNow } from '../../shell/relative';
import { InboxEmpty } from './inbox-empty';
import { InboxRowList } from './inbox-row-list';
import { inboxRowOf, InboxRowItem, OpenRowKind, type OpenRow } from './inbox-row-item';
import {
  inboxList,
  InboxTab,
  inboxTabMemory,
  narrowed,
  rememberScroll,
  type InboxSearch,
} from './inbox-search';
import { ResolvedContent } from './resolved-content';
import { useInboxKeys } from './use-inbox-keys';
import { useInboxSelection } from './use-inbox-selection';

/** Resolved: the cards that are over, in the panel's list, and the selected one's content. */
export function ResolvedInbox({
  search,
  listHost,
  onClearFilters,
}: {
  readonly search: InboxSearch;
  readonly listHost: HTMLElement | null;
  readonly onClearFilters: () => void;
}) {
  const now = useNow();
  const list = inboxList(search, new Date(now));
  const rows = useInboxRows(list);
  const { closeSheet, panelOverContent } = useFrameSlots();
  const shown: OpenRow[] = rows.rows.map(inboxRowOf);

  const selection = useInboxSelection({ tab: InboxTab.Resolved, list, rows: shown, page: rows });
  const item = selection.row?.kind === OpenRowKind.Inbox ? selection.row.row.items[0] : null;

  useInboxKeys({
    count: shown.length,
    optionCount: 0,
    onMove: selection.move,
    onChoose: () => undefined,
    onNote: () => undefined,
    onAsk: () => undefined,
    onSubmit: () => undefined,
    onDismiss: () => undefined,
    onHelp: () => undefined,
  });

  const picker = (
    <InboxRowList
      label="Inbox"
      rows={shown}
      selected={selection.key}
      hasMore={rows.hasMore}
      loadingMore={rows.loadingMore}
      moreError={rows.moreError}
      onNearEnd={rows.loadMore}
      // The scroll the builder left the list at comes back with them.
      initialScroll={inboxTabMemory(InboxTab.Resolved).scrollTop}
      onScrollTop={(scrollTop) => {
        rememberScroll(InboxTab.Resolved, scrollTop);
      }}
      focusOnArrival
      onPick={(row) => {
        selection.select(row.key);
        // Where the panel is a sheet the pick has been made: show the card it chose.
        closeSheet();
      }}
      renderRow={(row) => (
        <InboxRowItem row={row} state={InboxListState.Resolved} now={now} failure={null} />
      )}
    />
  );

  // An empty list is told where the eye is: in the sheet when one covers the content, else in the content.
  const listEmpty = !rows.isPending && shown.length === 0;
  const empty = (
    <InboxEmpty tab={InboxTab.Resolved} narrowed={narrowed(search)} onClear={onClearFilters} />
  );

  return (
    <>
      {listHost === null
        ? null
        : createPortal(listEmpty && panelOverContent ? empty : picker, listHost)}
      <Stack gap="md" style={{ flex: 1 }}>
        {rows.error ? (
          <Alert color="red" title="Couldn't load the inbox">
            {rows.error.message}
          </Alert>
        ) : null}
        {listEmpty && !panelOverContent ? empty : null}
        {item === null ? null : <ResolvedContent key={item.id} item={item} />}
      </Stack>
    </>
  );
}
