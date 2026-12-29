import type { PrincipleKind } from '@10db/contracts';
import { Alert, Badge, Box, Group, Stack, Text, UnstyledButton } from '@mantine/core';
import {
  useDataTableColumns,
  type DataTableColumn,
  type DataTableSortStatus,
} from 'mantine-datatable';
import { RecordTable } from '../../shell/record-table';
import type { ReactNode } from 'react';
import { withColumnHeader } from '../../shell/column-header';
import { columnChoices, ColumnsMenu, hiddenColumns, toggleColumn } from '../../shell/columns-menu';
import { PRINCIPLE_KIND_COLORS, PRINCIPLE_KIND_LABELS } from './knowledge-labels';
import { pagerProps, type TablePage } from '../../shell/table-pager';
import { PAGE_SIZES } from './knowledge-paging';
import { RaisedPanel } from '../../shell/raised-panel';
import { PageLoading, PageLoadingShape, SKELETON_ON_PANEL } from '../../shell/page-loading';

/** An unsorted list's: none of its columns sorts, so this is never drawn. */
const UNSORTED = { columnAccessor: '', direction: 'asc' } as const;

/** The accessor of a list's last column, the row's menu, whose header holds the Columns menu. */
export const ACTIONS_COLUMN = 'actions';

export function KindBadge({ kind }: { readonly kind: PrincipleKind }) {
  return (
    <Badge size="sm" variant="light" color={PRINCIPLE_KIND_COLORS[kind]}>
      {PRINCIPLE_KIND_LABELS[kind]}
    </Badge>
  );
}

/** A row's text, which opens the record: the keyboard's way to what a row click does. */
export function OpenRecordText({
  label,
  children,
  onOpen,
}: {
  /** The record's words, which the button's name carries. */
  readonly label: string;
  readonly children: ReactNode;
  readonly onOpen: () => void;
}) {
  return (
    <UnstyledButton
      aria-label={`Open ${label}`}
      onClick={(event) => {
        // The row's own click does the same; one opening is enough.
        event.stopPropagation();
        onOpen();
      }}
      style={{ textAlign: 'left', display: 'block', width: '100%' }}
    >
      {children}
    </UnstyledButton>
  );
}

/** A cell whose clicks stay in it, so a menu or a button in it never opens the row. */
export function ActionsCell({ children }: { readonly children: ReactNode }) {
  return (
    <Box
      onClick={(event) => {
        event.stopPropagation();
      }}
    >
      {children}
    </Box>
  );
}

/**
 * A Knowledge list as a table. Columns resize and sort, the first column's and Type's filters narrow it
 * (`withColumnHeader` draws the headers that sort or filter),
 * the Columns menu in the corner hides and shows columns, and the layout is kept per list in the window's
 * storage under `storeKey`. Clicking a row opens it. The list sorts and pages it, in the daemon or in the view: `records` is one
 * page and the pager below asks for another. A list with nothing to show still draws its header, so its
 * filters stay in reach: its body says `empty`, or why it failed, or draws placeholders while it loads.
 */
export function KnowledgeTable<T>({
  label,
  storeKey,
  records,
  columns,
  idOf,
  onOpen,
  sort = UNSORTED,
  onSort = () => undefined,
  paging,
  empty,
  emptyAlso = null,
  loading = null,
  failure = null,
  flush = false,
  openId,
}: {
  readonly label: string;
  readonly storeKey: string;
  readonly records: readonly T[];
  readonly columns: DataTableColumn<T>[];
  readonly idOf: (record: T) => string;
  readonly onOpen?: (record: T) => void;
  readonly sort?: DataTableSortStatus<T>;
  readonly onSort?: (next: DataTableSortStatus<T>) => void;
  /** The page shown, the daemon's or the list's own; without one the table lists every record it is given. */
  readonly paging?: TablePage;
  readonly empty: ReactNode;
  /** A second line under `empty`, set apart from it. */
  readonly emptyAlso?: ReactNode;
  /** What assistive tech hears while the list has nothing to show yet, such as "Loading decisions". */
  readonly loading?: string | null;
  /** Why the list could not be read, which stands in for its rows. */
  readonly failure?: { readonly title: string; readonly message: string } | null;
  /** Drawn flat, for a caller that holds the table in a card of its own. */
  readonly flush?: boolean;
  /** The record open in the drawer, whose row stays marked. */
  readonly openId?: string | null;
}) {
  const { effectiveColumns, columnsToggle, setColumnsToggle } = useDataTableColumns<T>({
    key: storeKey,
    columns,
  });
  // The stored layout knows only the columns it has seen, and the hook drops or hides any other, such as
  // State when Past is chosen. So the list's own columns are drawn, with the stored widths, and a column
  // hides only when the builder switched it off.
  const off = hiddenColumns(columns, columnsToggle);
  const stored = new Map(effectiveColumns.map((c) => [String(c.accessor), c]));
  const choices = columnChoices(columns, columnsToggle);
  const toggle = (accessor: string): void => {
    setColumnsToggle(toggleColumn(columns, columnsToggle, accessor));
  };
  const shown = columns.map((c): DataTableColumn<T> => {
    const accessor = String(c.accessor);
    const width = stored.get(accessor)?.width ?? c.width;
    // The Columns menu hides and shows columns, so mantine-datatable's own unnamed hide button is left off.
    const drawn = {
      ...withColumnHeader(c, sort, onSort),
      ...(width === undefined ? {} : { width }),
      hidden: c.toggleable === true && off.has(accessor),
      toggleable: false,
    };
    return accessor === ACTIONS_COLUMN
      ? {
          ...drawn,
          title: (
            <Group justify="flex-end">
              <ColumnsMenu choices={choices} onToggle={toggle} />
            </Group>
          ),
        }
      : drawn;
  });
  const rows = failure === null ? records : [];
  const table = (
    <RecordTable<T>
      aria-label={label}
      storeColumnsKey={storeKey}
      records={[...rows]}
      columns={shown}
      idAccessor={idOf}
      backgroundColor="transparent"
      verticalSpacing="sm"
      horizontalSpacing="md"
      highlightOnHover
      {...(rows.length === 0 ? { minHeight: 160 } : {})}
      emptyState={
        failure !== null ? (
          <Alert color="red" title={failure.title} style={{ pointerEvents: 'auto' }}>
            {failure.message}
          </Alert>
        ) : loading === null ? (
          <Stack gap="xs" ta="center" maw={420}>
            <Text c="dimmed" size="sm">
              {empty}
            </Text>
            {emptyAlso}
          </Stack>
        ) : (
          <Box
            w="100%"
            px="md"
            {...(SKELETON_ON_PANEL === undefined ? {} : { className: SKELETON_ON_PANEL })}
          >
            <PageLoading shape={PageLoadingShape.Lines} label={loading} />
          </Box>
        )
      }
      {...(onOpen
        ? {
            onRowClick: ({ record }: { record: T }) => {
              onOpen(record);
            },
            // A press on another row opens that record instead of closing the open one's drawer.
            customRowAttributes: () => ({ 'data-keeps-drawer': '' }),
          }
        : {})}
      {...(openId === undefined
        ? {}
        : {
            rowStyle: (record: T) =>
              idOf(record) === openId
                ? { background: 'var(--mantine-color-default-hover)' }
                : undefined,
          })}
      {...pagerProps(paging, PAGE_SIZES)}
    />
  );
  return flush ? table : <RaisedPanel>{table}</RaisedPanel>;
}
