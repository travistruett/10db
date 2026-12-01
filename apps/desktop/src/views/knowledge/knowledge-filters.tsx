import { clampKnowledgeSearch, KNOWLEDGE_SEARCH_MAX_LENGTH } from '@10db/contracts';
import { Group, Pill, SegmentedControl, Stack, TextInput, TreeSelect } from '@mantine/core';
import { IconFolder, IconLeaf, IconSearch } from '@tabler/icons-react';
import { SCOPE_ALL_PROJECTS } from './knowledge-labels';
import { scopeTree } from './knowledge-scope-tree';
import { isShelf, KnowledgeShelf, SHELF_LABELS } from './knowledge-shelf';

export interface FilterState {
  /** The ticked nodes of the scope tree (`scopeNarrowing` says what they mean); none is any scope. */
  readonly picked: readonly string[];
  readonly q: string;
}

export const NO_FILTERS: FilterState = { picked: [], q: '' };

export interface ShelfChoice {
  readonly shelf: KnowledgeShelf;
  /** How many records wait there, said beside its name; null says nothing. */
  readonly count: number | null;
}

/**
 * What a list's filters are and how to change them. The first column's filter holds the shelf and the
 * search, the Scope column's filter the scope; both tabs share the search and the scope.
 */
export interface ListControls {
  readonly shelves: readonly ShelfChoice[];
  readonly shelf: KnowledgeShelf;
  readonly onShelf: (next: KnowledgeShelf) => void;
  readonly filters: FilterState;
  /** The project's name, the scope tree's middle node. */
  readonly projectName: string;
  readonly areas: readonly string[];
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

/** The Scope column's filter: a tree of All Projects, this project and its areas, any of them ticked. */
export function ScopeFilter({ controls }: { readonly controls: ListControls }) {
  const { filters, projectName, areas, onFilters } = controls;
  return (
    <TreeSelect
      aria-label="Scope"
      placeholder="Any Scope"
      size="xs"
      w={240}
      mode="checkbox"
      checkedStrategy="parent"
      defaultExpandAll
      expandOnClick={false}
      clearable
      clearButtonProps={{ 'aria-label': 'Clear scope' }}
      data={scopeTree(projectName, areas, SCOPE_ALL_PROJECTS)}
      value={[...filters.picked]}
      onChange={(picked) => {
        onFilters({ ...filters, picked });
      }}
      renderPill={({ node, onRemove, disabled, readOnly }) => (
        <Pill withRemoveButton={!readOnly} onRemove={onRemove} disabled={disabled ?? false}>
          <Group gap={4} wrap="nowrap">
            {node.children ? <IconFolder size={12} /> : <IconLeaf size={12} />}
            {node.label}
          </Group>
        </Pill>
      )}
      // Inside the filter's popover: a dropdown in a portal would count as a click outside and close it.
      comboboxProps={{ withinPortal: false }}
    />
  );
}
