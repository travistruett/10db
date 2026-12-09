// The start page's two page tables, the pages found in the code and the project's pages, share one grid:
// the same lead column (a checkbox in one, a mark in the other), Route and last column widths, and row look,
// so a page's name, route and last cell start at the same x in both at every width.

/** The lead column: Pages' checkbox, Found in the Code's mark. */
export const LEAD_COLUMN_PX = 44;

/** The Route column. */
export const ROUTE_COLUMN_WIDTH = '30%';

/** The last column: when a page changed, or a found page's Add and Dismiss. */
export const LAST_COLUMN_PX = 150;

/** Both tables' rows: compact, flush on a raised panel. */
export const PAGE_TABLE_LOOK = {
  backgroundColor: 'transparent',
  verticalSpacing: 6,
  horizontalSpacing: 'md',
} as const;
