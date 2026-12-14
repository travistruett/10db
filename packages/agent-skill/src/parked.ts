import { BoardStatus, TaskStatus } from '@10db/contracts';

interface Card {
  readonly status?: string | undefined;
  readonly boardStatus?: string | undefined;
  readonly boardColumnId?: string | null | undefined;
}

/**
 * Whether a board column of its own holds the card, which keeps 10db from starting it whatever its states read.
 * Null is unknown: a finished or removed task's record says nothing of it, nor does an answer that names no
 * column. Which column is never printed.
 */
export function parkedOf({ status, boardStatus, boardColumnId }: Card): boolean | null {
  const finished = status === TaskStatus.Done && boardStatus === BoardStatus.Done;
  if (finished || status === TaskStatus.Cancelled || boardColumnId === undefined) return null;
  return boardColumnId !== null;
}
