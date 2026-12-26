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

/** The first `limit` items on one line, then how many more there are: "a, b and 2 more". */
export function firstFew(items: readonly string[], limit: number): string {
  const more = items.length - limit;
  const shown = items.slice(0, limit).join(', ');
  return more > 0 ? `${shown} and ${String(more)} more` : shown;
}

/** The first `limit` items as bullet lines, then a last bullet that counts the rest. */
export function firstLines(items: readonly string[], limit: number): string[] {
  const more = items.length - limit;
  const shown = items.slice(0, limit).map((item) => `- ${item}`);
  return more > 0 ? [...shown, `- and ${String(more)} more`] : shown;
}
