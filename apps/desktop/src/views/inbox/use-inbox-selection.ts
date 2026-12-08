import type { InboxListState } from '@10db/contracts';
import { useEffect, useState } from 'react';
import type { InboxList, useInboxRows } from '../../daemon/inbox-queries';
import { inboxStateMemory, rememberSelected } from './inbox-search';
import { nextSelection } from './inbox-selection';

/** A page of the list is on its way for a move past the loaded end: how many rows there were, and the last failure. */
interface AwaitedPage {
  readonly length: number;
  readonly failure: Error | null;
}

/**
 * The selected row of one Inbox state's list. Selection follows the row's key, not its position: the row shown
 * is pinned at once, so a row that sorts in ahead never takes it over, and when the selected row leaves, the
 * row at its index takes its place.
 */
export function useInboxSelection<Row extends { readonly key: string }>({
  state,
  list,
  rows,
  page,
  onReplaced,
  onMoved,
}: {
  readonly state: InboxListState;
  /** The search and filters the rows were read with; a change lands on the new list's rows. */
  readonly list: InboxList;
  /** The rows as the list draws them. */
  readonly rows: readonly Row[];
  readonly page: Pick<
    ReturnType<typeof useInboxRows>,
    'isPending' | 'isPlaceholder' | 'hasMore' | 'loadingMore' | 'moreError' | 'loadMore'
  >;
  /** The selected row gave way to another by itself. Called during render, so it may only set state. */
  readonly onReplaced?: () => void;
  /** The builder moved the selection, by a pick or the keys. May be called during render, as above. */
  readonly onMoved?: () => void;
}) {
  const keys = rows.map((row) => row.key);
  // The row the builder left the state at comes back with them.
  const [selectedKey, setSelectedKey] = useState<string | null>(inboxStateMemory(state).selected);
  const [lastIndex, setLastIndex] = useState(0);
  // The old rows stay until the new list's first page arrives; a selection they do not hold goes to the first.
  const listKey = JSON.stringify(list);
  const [seenList, setSeenList] = useState(listKey);
  const [firstRowDue, setFirstRowDue] = useState(false);
  if (seenList !== listKey) {
    setSeenList(listKey);
    setFirstRowDue(true);
  }
  // Until the list's first page is in, the remembered row has nothing to be found in: it is kept as it is.
  const loaded = !page.isPending;
  // A new search or filter lands on its first row once its first page is in, not on the old row's index.
  let fromKey = selectedKey;
  let fromIndex = lastIndex;
  if (firstRowDue && loaded && !page.isPlaceholder) {
    setFirstRowDue(false);
    fromKey = selectedKey !== null && keys.includes(selectedKey) ? selectedKey : (keys[0] ?? null);
    fromIndex = 0;
  }
  const pick = loaded
    ? nextSelection(keys, fromKey, fromIndex)
    : { key: selectedKey, index: lastIndex };
  if (pick.key !== selectedKey) {
    setSelectedKey(pick.key);
    if (selectedKey !== null) onReplaced?.();
  }
  if (pick.index !== lastIndex) setLastIndex(pick.index);
  useEffect(() => {
    if (loaded) rememberSelected(state, pick.key);
  }, [loaded, state, pick.key]);

  const [awaiting, setAwaiting] = useState<AwaitedPage | null>(null);
  const select = (key: string): void => {
    setAwaiting(null);
    setSelectedKey(key);
    onMoved?.();
  };
  // A move past the loaded end waits for the page it asked for, then goes to the first new row; the page
  // failing, or turning out empty, drops it.
  if (awaiting !== null) {
    const newKey = keys[awaiting.length];
    if (newKey !== undefined) {
      select(newKey);
    } else if (
      !page.loadingMore &&
      (!page.hasMore || (page.moreError !== null && page.moreError !== awaiting.failure))
    )
      setAwaiting(null);
  }

  /** One row down or up; false when there is no row that way, so the key keeps its default action. */
  const move = (delta: 1 | -1): boolean => {
    const next = rows[pick.index + delta];
    if (next !== undefined) {
      select(next.key);
      return true;
    }
    // Past the loaded end: ask for the next page and move when it lands; at the true end, nothing moves.
    if (delta !== 1 || !page.hasMore) return false;
    page.loadMore();
    setAwaiting({ length: rows.length, failure: page.moreError });
    return true;
  };

  return {
    key: pick.key,
    row: !loaded || pick.key === null ? null : (rows[pick.index] ?? null),
    /** The row after the selected one. */
    following: rows[pick.index + 1],
    select,
    move,
  };
}
