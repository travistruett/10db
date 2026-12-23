import { BoardStatus, type ProjectId } from '@10db/contracts';
import { useLocalStorage } from '@mantine/hooks';
import { columnKeyId, type ColumnKey, type LayoutColumn } from './board-layout';

/** The builder can fold the human columns (Icebox among them) and Done: the ones that grow without bound. */
export function isCollapsible(key: ColumnKey): boolean {
  return key.kind === 'human' || key.status === BoardStatus.Done;
}

/** A human column holds parked work, so it starts folded; Done starts open. */
const startsFolded = (key: ColumnKey): boolean => key.kind === 'human';

/** The columns the builder turned over from how they start, by key. */
export type TurnedColumns = readonly string[];

function isFolded(key: ColumnKey, turned: TurnedColumns): boolean {
  return isCollapsible(key) && startsFolded(key) !== turned.includes(columnKeyId(key));
}

/**
 * Whether a column shows as a narrow rail: it is empty, or folded. Ready stays open while empty, because its
 * foot holds Add Task. A search opens every column it found something in, folded or not.
 */
export function isRail(column: LayoutColumn, turned: TurnedColumns, searching = false): boolean {
  if (column.tasks.length === 0) {
    return !(column.key.kind === 'system' && column.key.status === BoardStatus.Ready);
  }
  return !searching && isFolded(column.key, turned);
}

/** The stored choice: a list of column keys; anything else reads as none turned. */
export function parseTurned(value: string | undefined): string[] {
  try {
    if (value === undefined) return [];
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

export interface ColumnFolds {
  readonly turned: TurnedColumns;
  /** Folds the column, or opens it again. */
  readonly toggle: (key: ColumnKey) => void;
}

/** The columns the builder folded or opened, remembered per project in this browser only. */
export function useColumnFolds(projectId: ProjectId): ColumnFolds {
  const [turned, setTurned] = useLocalStorage<string[]>({
    key: `tendb.board-folds.${projectId}`,
    defaultValue: [],
    getInitialValueInEffect: false,
    deserialize: parseTurned,
  });
  return {
    turned,
    toggle: (key) => {
      const id = columnKeyId(key);
      setTurned((current) =>
        current.includes(id) ? current.filter((c) => c !== id) : [...current, id],
      );
    },
  };
}
