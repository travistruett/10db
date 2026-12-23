import { NESTED_LEVELS_MAX, type ChatDto } from '@10db/contracts';

/** Whether another session can be nested in this one: a tree has only so many levels. */
export function canNest({ parent }: Pick<ChatDto, 'parent'>): boolean {
  const level = parent === null ? 1 : parent.above.length + 2;
  return level < NESTED_LEVELS_MAX;
}
