import { clampKnowledgeSearch, KNOWLEDGE_SEARCH_MAX_LENGTH } from '@10db/contracts';
import { SegmentedControl, Stack, TextInput } from '@mantine/core';
import { IconSearch } from '@tabler/icons-react';
import { ALL_RECORDS } from './knowledge-places';
import { isShelf, KnowledgeShelf, SHELF_LABELS } from './knowledge-shelf';

export interface FilterState {
  /** The chosen node of the tree beside the lists (`knowledge-places.ts`). */
  readonly place: string;
  readonly q: string;
}

export const NO_FILTERS: FilterState = { place: ALL_RECORDS, q: '' };

export interface ShelfChoice {
  readonly shelf: KnowledgeShelf;
  /** How many records wait there, said beside its name; null says nothing. */
  readonly count: number | null;
}

/**
 * What a list's filters are and how to change them. The first column's filter holds the shelf and the
 * search; both tabs share the search and the place chosen in the tree.
 */
export interface ListControls {
  readonly shelves: readonly ShelfChoice[];
  readonly shelf: KnowledgeShelf;
  readonly onShelf: (next: KnowledgeShelf) => void;
  readonly filters: FilterState;
  readonly onFilters: (next: FilterState) => void;
}

/** Whether the first column's filter narrows the list: a shelf other than Current, or a search. */
export function firstColumnFiltering(c: ListControls): boolean {
  return c.shelf !== KnowledgeShelf.Current || c.filters.q.trim() !== '';
}

/** The first column's filter: which shelf, and the search. */
export function ShelfSearchFilter({ controls }: { readonly controls: ListControls }) {
  const { shelves, shelf, onShelf, filters, onFilters } = controls;
  return (
    <Stack gap="xs" w={280}>
      <SegmentedControl
        aria-label="Show"
        size="xs"
        fullWidth
        value={shelf}
        onChange={(next) => {
          if (isShelf(next)) onShelf(next);
        }}
        data={shelves.map(({ shelf: s, count }) => ({
          value: s,
          label: count ? `${SHELF_LABELS[s]} ${String(count)}` : SHELF_LABELS[s],
        }))}
      />
      <TextInput
        aria-label="Search"
        placeholder="Search"
        size="xs"
        data-autofocus
        maxLength={KNOWLEDGE_SEARCH_MAX_LENGTH}
        leftSection={<IconSearch size={14} stroke={1.5} />}
        value={filters.q}
        onChange={(e) => {
          // maxLength may count graphemes in the Tauri webview (WebKit), so cap in code as well.
          onFilters({ ...filters, q: clampKnowledgeSearch(e.currentTarget.value) });
        }}
      />
    </Stack>
  );
}
