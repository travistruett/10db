import { UpdateKind, type UpdateDto } from '@10db/contracts';
import { Alert, Button, Group, Stack, Text } from '@mantine/core';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useMarkUpdates, useUpdates } from '../../daemon/updates-queries';
import { useFrameSlots } from '../../shell/frame-slots';
import { ProjectLabel } from '../../shell/project-label';
import { useNow } from '../../shell/relative';
import { shortAgo } from '../factory/short-ago';
import { CardReplyUpdate } from './card-reply-update';
import { InboxEmpty } from './inbox-empty';
import { Lines } from './inbox-row-item';
import { InboxRowList } from './inbox-row-list';
import {
  InboxTab,
  inboxTabMemory,
  narrowed,
  rememberScroll,
  type InboxSearch,
} from './inbox-search';
import { RadarUpdate } from './radar-update';
import { filterUpdates, updateLine, updateTitle } from './update-rows';
import { useInboxKeys } from './use-inbox-keys';
import { useInboxSelection } from './use-inbox-selection';
import { WatchpointUpdate } from './watchpoint-update';
import { WentAheadUpdate } from './went-ahead-update';

function UpdateRow({ update, now }: { readonly update: UpdateDto; readonly now: number }) {
  const line = updateLine(update);
  return (
    <Lines
      titleLines={2}
      unread={update.unread}
      title={updateTitle(update)}
      count={1}
      age={shortAgo(update.at, now)}
      second={
        <>
          {update.projectId === null ? null : (
            <ProjectLabel projectId={update.projectId} showName={false} />
          )}
          <Text
            fz={12}
            c={line.warns ? 'var(--mantine-color-yellow-text)' : 'dimmed'}
            truncate
            style={{ minWidth: 0 }}
          >
            {line.text}
          </Text>
        </>
      }
      failure={null}
    />
  );
}

function UpdateContent({ update }: { readonly update: UpdateDto }) {
  switch (update.kind) {
    case UpdateKind.Watchpoint:
      return <WatchpointUpdate update={update} />;
    case UpdateKind.Radar:
      return <RadarUpdate update={update} />;
    case UpdateKind.WentAhead:
      return <WentAheadUpdate update={update} />;
    case UpdateKind.CardReply:
      return <CardReplyUpdate update={update} />;
  }
}

/** Marks what is listed read at once; it says so when nothing is left unread. */
function ReadAll({ updates }: { readonly updates: readonly UpdateDto[] }) {
  const mark = useMarkUpdates();
  const unread = updates.filter((update) => update.unread);
  return (
    <Group justify="flex-end" h={24} mb={6} px={12} style={{ flex: 'none' }}>
      {unread.length === 0 ? (
        <Text fz={12} c="dimmed">
          All read
        </Text>
      ) : (
        <Button
          size="compact-xs"
          variant="default"
          onClick={() => {
            mark.mutate({ updates: unread, read: true });
          }}
        >
          Mark All Read
        </Button>
      )}
    </Group>
  );
}

/**
 * Updates: what the builder asked to be told of and need not answer, one row per watchpoint in each project, per
 * Radar report, per project's questions 10db went ahead on and per reply that came after its card was answered. Opening a row reads it. A row read while it is open
 * stays as it is when more lands in it, so news that comes while the builder is away is still unread when they look.
 */
export function UpdatesInbox({
  search,
  listHost,
  onClearFilters,
}: {
  readonly search: InboxSearch;
  /** The element in the panel the list is drawn into; null until the frame has drawn the panel. */
  readonly listHost: HTMLElement | null;
  readonly onClearFilters: () => void;
}) {
  const now = useNow();
  const updates = useUpdates();
  const { mutate: mark } = useMarkUpdates();
  const { closeSheet, panelOverContent } = useFrameSlots();
  const shown = filterUpdates(updates.data ?? [], search);
  const rows = shown.map((update) => ({ key: update.key, element: update.key, update }));
  // Whether the builder opened the row on show, by coming to the list, a pick or the keys. A row that took the place of
  // one that left, or the first to land in an empty list, is on show with nobody asking for it.
  const [asked, setAsked] = useState(() => !document.hidden);
  if (asked && !updates.isPending && rows.length === 0) setAsked(false);
  const selection = useInboxSelection({
    tab: InboxTab.Updates,
    list: { q: search.q, project: search.project },
    rows,
    page: {
      isPending: updates.isPending,
      isPlaceholder: false,
      hasMore: false,
      loadingMore: false,
      moreError: null,
      loadMore: () => undefined,
    },
    onReplaced: () => {
      setAsked(false);
    },
    onMoved: () => {
      setAsked(true);
    },
  });
  const selected = selection.row?.update ?? null;

  // Shown is read: a sheet over the content shows only the list, so its row is not read until the sheet goes.
  const readKey = panelOverContent || selected === null ? null : selected.key;
  const read = (update: UpdateDto | null): void => {
    if (update?.unread === true) mark({ updates: [update], read: true });
  };
  useEffect(() => {
    if (readKey !== null && asked) read(selected);
    // Only the builder opening a row reads it: not Mark Unread, and not more landing in the row on show.
    // oxlint-disable-next-line react/exhaustive-deps
  }, [readKey]);

  useInboxKeys({
    count: rows.length,
    optionCount: 0,
    onMove: selection.move,
    onChoose: () => undefined,
    onNote: () => undefined,
    onAsk: () => undefined,
    onSubmit: () => undefined,
    onDismiss: () => undefined,
    onHelp: () => undefined,
  });

  const listEmpty = !updates.isPending && updates.error === null && rows.length === 0;
  const empty = (
    <InboxEmpty tab={InboxTab.Updates} narrowed={narrowed(search)} onClear={onClearFilters} />
  );
  return (
    <>
      {listHost === null
        ? null
        : createPortal(
            listEmpty ? (
              panelOverContent ? (
                empty
              ) : null
            ) : (
              <>
                {updates.data === undefined ? null : <ReadAll updates={shown} />}
                <InboxRowList
                  label="Updates"
                  rows={rows}
                  selected={selection.key}
                  hasMore={false}
                  loadingMore={false}
                  moreError={null}
                  onNearEnd={() => undefined}
                  initialScroll={inboxTabMemory(InboxTab.Updates).scrollTop}
                  onScrollTop={(scrollTop) => {
                    rememberScroll(InboxTab.Updates, scrollTop);
                  }}
                  onPick={(row) => {
                    // The row on show again: it may have more in it since it was read.
                    if (row.key === selection.key) read(row.update);
                    selection.select(row.key);
                    closeSheet();
                  }}
                  renderRow={(row) => <UpdateRow update={row.update} now={now} />}
                />
              </>
            ),
            listHost,
          )}
      <Stack gap="md" style={{ flex: 1 }}>
        {updates.error ? (
          <Alert color="red" title="Couldn't load the updates">
            {updates.error.message}
          </Alert>
        ) : null}
        {listEmpty && !panelOverContent ? empty : null}
        {selected === null ? null : <UpdateContent key={selected.key} update={selected} />}
      </Stack>
    </>
  );
}
