import { Table } from '@mantine/core';
import { DataTable, type DataTableColumn, type DataTableProps } from 'mantine-datatable';
import type { ReactNode } from 'react';
import classes from './record-table.module.css';

/**
 * What a cell says of its column once the row stacks: the column's name over its value, or that it leads the card.
 * `withColumnHeader` sets the name itself, since it turns the title into a header with buttons.
 */
export function cellAttributes(label: string): Record<string, unknown> {
  return { 'data-label': label };
}

/** A column with its name on its cells; the first one shown leads the card and needs none. */
function named<T>(column: DataTableColumn<T>, lead: boolean): DataTableColumn<T> {
  const own = column.customCellAttributes;
  const label = typeof column.title === 'string' ? column.title : null;
  return {
    ...column,
    customCellAttributes: (record, index) => ({
      ...(label === null || label === '' ? {} : cellAttributes(label)),
      ...own?.(record, index),
      ...(lead ? { 'data-lead': '' } : {}),
    }),
  };
}

/**
 * mantine-datatable's table for a place that may be narrow: where a row of columns would be cut off (the phone, a
 * split window) each record is a card instead, its first column on top and the others under their names. The headers
 * that sort or filter stay, in a row above the cards.
 */
export function RecordTable<T>(props: DataTableProps<T>) {
  const { columns } = props;
  if (columns === undefined)
    return (
      <div className={classes['frame']}>
        <DataTable<T> {...props} />
      </div>
    );
  const first = columns.find((column) => column.hidden !== true);
  return (
    <div className={classes['frame']}>
      <DataTable<T> {...props} columns={columns.map((column) => named(column, column === first))} />
    </div>
  );
}

/**
 * The same for a table written by hand: its cells carry `data-lead` or `data-label` themselves. Wide enough, it keeps
 * its columns and scrolls sideways under `minWidth`.
 */
export function StackingTable({
  minWidth,
  children,
}: {
  readonly minWidth: number;
  readonly children: ReactNode;
}) {
  return (
    <div className={classes['frame']}>
      <Table.ScrollContainer minWidth={minWidth}>{children}</Table.ScrollContainer>
    </div>
  );
}
