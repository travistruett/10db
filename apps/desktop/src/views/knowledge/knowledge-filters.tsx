import { clampKnowledgeSearch, KNOWLEDGE_SEARCH_MAX_LENGTH } from '@10db/contracts';
import { SegmentedControl, Stack, TextInput, TreeSelect, type TreeNodeData } from '@mantine/core';
import { IconSearch } from '@tabler/icons-react';
import type { DataTableColumn } from 'mantine-datatable';
import type { ReactNode } from 'react';
import { ALL_RECORDS, GONE, partMatches } from './knowledge-places';
import { isShelf, KnowledgeShelf, SHELF_LABELS } from './knowledge-shelf';

export interface FilterState {
  /** The chosen node of the tree of parts (`knowledge-places.ts`). */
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
 * What a list's filters are and how to change them. The first column's filter holds the shelf, the search
 * and, when the tree has no room beside the list, the place; both tabs share the search and the place.
 */
export interface ListControls {
  readonly shelves: readonly ShelfChoice[];
  readonly shelf: KnowledgeShelf;
  readonly onShelf: (next: KnowledgeShelf) => void;
  readonly filters: FilterState;
  readonly onFilters: (next: FilterState) => void;
  /** What the chosen place is called; null while nothing is chosen. */
  readonly placeName: string | null;
  /** What else reaches work at the chosen place, said with the list; null when nothing does. */
  readonly also: ReactNode;
  /** The places to offer in the filter; null while the tree beside the list offers them. */
  readonly places: { readonly projectName: string; readonly nodes: TreeNodeData[] } | null;
  /** The filter's popover, which stays open while a shelf swaps one list for another. */
  readonly filterOpened: boolean;
  readonly onFilterOpened: (next: boolean) => void;
}

/** What the first column is called, which says the shelf where the list already has words. */
export function firstColumnTitle(what: string, shelf: KnowledgeShelf): string {
  switch (shelf) {
    case KnowledgeShelf.Pending:
      return `Proposed ${what}`;
    case KnowledgeShelf.Current:
      return what;
    case KnowledgeShelf.Past:
      return `Past ${what}`;
  }
}

/** The filter of a list's first column, and whether it narrows the list. */
export function firstColumnFilter(
  c: ListControls,
): Pick<DataTableColumn<never>, 'filter' | 'filtering' | 'filterPopoverProps'> {
  return {
    filter: <ListFilter controls={c} />,
    filtering:
      c.shelf !== KnowledgeShelf.Current ||
      c.filters.q.trim() !== '' ||
      (c.places !== null && c.filters.place !== ALL_RECORDS),
    filterPopoverProps: { opened: c.filterOpened, onChange: c.onFilterOpened },
  };
}

/** What an empty list says at the chosen place, or null when no place is chosen. */
export function emptyAtPlace(what: string, c: ListControls): string | null {
  if (c.placeName === null) return null;
  return c.shelf === KnowledgeShelf.Past
    ? `No past ${what} for ${c.placeName}.`
    : `No ${what} for ${c.placeName} yet.`;
}

/** The first column's filter: which shelf, the search and, without the tree beside the list, which part. */
function ListFilter({ controls }: { readonly controls: ListControls }) {
  const { shelves, shelf, onShelf, filters, onFilters, places } = controls;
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
      {places === null ? null : (
        <TreeSelect
          aria-label={`Part of ${places.projectName}`}
          placeholder={`Any part of ${places.projectName}`}
          size="xs"
          searchable
          clearable
          clearButtonProps={{ 'aria-label': 'Clear the part' }}
          filter={partMatches}
          nothingFoundMessage="No part by that name"
          defaultExpandedValues={[GONE]}
          maxDropdownHeight={280}
          // Inside the popover, or a click on a part would count as one outside it and close it.
          comboboxProps={{ withinPortal: false }}
          data={places.nodes}
          value={filters.place === ALL_RECORDS ? null : filters.place}
          onChange={(next) => {
            // The heading over the parts that are gone is no place of its own.
            if (next !== GONE) onFilters({ ...filters, place: next ?? ALL_RECORDS });
          }}
        />
      )}
    </Stack>
  );
}
