import {
  BoardStatus,
  SYSTEM_COLUMN_LABEL,
  type BoardColumnDto,
  type BoardColumnId,
  type TaskDto,
} from '@10db/contracts';

export type ColumnKey =
  | { readonly kind: 'human'; readonly id: BoardColumnId }
  | { readonly kind: 'system'; readonly status: BoardStatus };

export interface LayoutColumn {
  readonly key: ColumnKey;
  readonly label: string;
  readonly tasks: readonly TaskDto[];
}

/** The derived columns, in order, right of the human columns: what waits on the builder leads the work. */
export const SYSTEM_COLUMNS: readonly BoardStatus[] = [
  BoardStatus.Blocked,
  BoardStatus.Backlog,
  BoardStatus.Ready,
  BoardStatus.InProgress,
  BoardStatus.InReview,
  BoardStatus.Done,
];

/**
 * Cards a column draws at first, and how many more each scroll to its foot adds: a board of hundreds
 * of tasks mounts a few dozen cards, so the click that opens it paints at once.
 */
export const BOARD_PAGE = 25;

export function columnKeyId(key: ColumnKey): string {
  switch (key.kind) {
    case 'human':
      return `human:${key.id}`;
    case 'system':
      return `system:${key.status}`;
  }
}

export function sameColumn(a: ColumnKey, b: ColumnKey): boolean {
  return columnKeyId(a) === columnKeyId(b);
}

const byOrder = (a: TaskDto, b: TaskDto) => a.boardOrder - b.boardOrder;
const recentFirst = (a: TaskDto, b: TaskDto) => b.updatedAt.localeCompare(a.updatedAt);

/**
 * The board's columns: the builder's human columns by position, then the system columns. A parked
 * task sits in its human column; every other task, and one whose column is gone, in the derived one
 * `statusOf` gives (`shownStatus`, or the daemon's own status where the runs are not at hand).
 */
export function boardLayout(
  columns: readonly BoardColumnDto[],
  tasks: readonly TaskDto[],
  statusOf: (task: TaskDto) => BoardStatus = (task) => task.boardStatus,
): LayoutColumn[] {
  const human = [...columns].sort((a, b) => a.position - b.position);
  const known = new Set(human.map((c) => c.id));
  const parkedIn = (task: TaskDto) =>
    task.boardColumnId !== null && known.has(task.boardColumnId) ? task.boardColumnId : null;
  return [
    ...human.map((column): LayoutColumn => ({
      key: { kind: 'human', id: column.id },
      label: column.name,
      tasks: tasks.filter((t) => parkedIn(t) === column.id).sort(byOrder),
    })),
    ...SYSTEM_COLUMNS.map((status): LayoutColumn => ({
      key: { kind: 'system', status },
      label: SYSTEM_COLUMN_LABEL[status],
      tasks: tasks
        .filter((t) => parkedIn(t) === null && statusOf(t) === status)
        .sort(status === BoardStatus.Done ? recentFirst : byOrder),
    })),
  ];
}
