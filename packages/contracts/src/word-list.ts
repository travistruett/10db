const listWith = (items: readonly string[], word: string): string =>
  items.length < 2
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} ${word} ${items.at(-1) ?? ''}`;

/** "a", "a and b", "a, b and c"; empty for no items. */
export function andList(items: readonly string[]): string {
  return listWith(items, 'and');
}

/** "a", "a or b", "a, b or c"; empty for no items. */
export function orList(items: readonly string[]): string {
  return listWith(items, 'or');
}
