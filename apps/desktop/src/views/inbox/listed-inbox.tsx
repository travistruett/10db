import { InboxListState } from '@10db/contracts';
import { Alert, Stack, Text } from '@mantine/core';
import { createPortal } from 'react-dom';
import { useInboxRows } from '../../daemon/inbox-queries';
import { useSlackStatus } from '../../daemon/people';
import { useFrameSlots } from '../../shell/frame-slots';
import { useNow } from '../../shell/relative';
import { InboxEmpty } from './inbox-empty';
import { InboxRowList } from './inbox-row-list';
import { inboxRowOf, InboxRowItem, OpenRowKind, type OpenRow } from './inbox-row-item';
import {
  inboxList,
  inboxStateMemory,
  narrowed,
  rememberScroll,
  type InboxSearch,
} from './inbox-search';
import { ResolvedContent } from './resolved-content';
import { useInboxKeys } from './use-inbox-keys';
import { useInboxSelection } from './use-inbox-selection';
import { WaitingContent } from './waiting-content';

function Rows({
  state,
  search,
  listHost,
  onClearFilters,
}: {
  readonly state: 'waiting' | 'resolved';
  readonly search: InboxSearch;
  readonly listHost: HTMLElement | null;
  readonly onClearFilters: () => void;
}) {
  const now = useNow();
  const list = inboxList(search, new Date(now));
  const rows = useInboxRows(list);
  const { closeSheet, panelOverContent } = useFrameSlots();
  const shown: OpenRow[] = rows.rows.map(inboxRowOf);

  const selection = useInboxSelection({ state, list, rows: shown, page: rows });
  const item = selection.row?.kind === OpenRowKind.Inbox ? selection.row.row.items[0] : null;

  useInboxKeys({
    count: shown.length,
    optionCount: 0,
    onMove: selection.move,
    onChoose: () => undefined,
    onNote: () => undefined,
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
      // The scroll the builder left the state at comes back with them.
      initialScroll={inboxStateMemory(state).scrollTop}
      onScrollTop={(scrollTop) => {
        rememberScroll(state, scrollTop);
      }}
      focusOnArrival
      onPick={(row) => {
        selection.select(row.key);
        // Where the panel is a sheet the pick has been made: show the card it chose.
        closeSheet();
      }}
      renderRow={(row) => <InboxRowItem row={row} state={state} now={now} failure={null} />}
    />
  );

  // An empty list is told where the eye is: in the sheet when one covers the content, else in the content.
  const listEmpty = !rows.isPending && shown.length === 0;
  const empty = <InboxEmpty state={state} narrowed={narrowed(search)} onClear={onClearFilters} />;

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
        {item === null ? null : state === InboxListState.Waiting ? (
          <WaitingContent key={item.id} item={item} />
        ) : (
          <ResolvedContent key={item.id} item={item} />
        )}
      </Stack>
    </>
  );
}

/**
 * Waiting and Resolved: the state's rows in the panel's list, and the selected row's content. Without a Slack
 * connection nobody can read a reply, so a sent question waits in Open and Waiting says so, asking for no page.
 */
export function ListedInbox({
  state,
  search,
  listHost,
  onClearFilters,
}: {
  readonly state: 'waiting' | 'resolved';
  readonly search: InboxSearch;
  readonly listHost: HTMLElement | null;
  readonly onClearFilters: () => void;
}) {
  const slack = useSlackStatus();
  if (state === InboxListState.Waiting) {
    if (slack.data === undefined) return null;
    if (!slack.data.workspaces.some((w) => w.state === 'connected'))
      return <Text c="dimmed">Slack isn't connected, so questions sent there wait in Open.</Text>;
  }
  return (
    <Rows
      key={state}
      state={state}
      search={search}
      listHost={listHost}
      onClearFilters={onClearFilters}
    />
  );
}
