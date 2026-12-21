// Draws the find bar's matches over the text a mounted article shows, with the CSS Custom Highlight
// API: no markup is added, so markdown, code blocks and links keep their own elements.

const MATCH = 'find-match';
const ACTIVE = 'find-active';
/** Marks text the page keeps for assistive technology only, such as an article's speaker heading. */
export const FIND_SKIP_ATTRIBUTE = 'data-find-skip';

/** Every case-insensitive occurrence of `query` inside one text node of `root`, in document order. */
export function textRanges(root: Element, query: string): Range[] {
  const needle = query.toLowerCase();
  if (needle === '') return [];
  const ranges: Range[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (node.parentElement?.closest(`[${FIND_SKIP_ATTRIBUTE}]`) != null) continue;
    const text = (node.textContent ?? '').toLowerCase();
    for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) {
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + needle.length);
      ranges.push(range);
    }
  }
  return ranges;
}

/** Paints `ranges`, the one at `active` (or the last, when the page shows fewer) more strongly; returns it. */
export function paintMatches(ranges: readonly Range[], active: number): Range | null {
  if (typeof CSS === 'undefined' || !('highlights' in CSS)) return ranges[0] ?? null;
  const current = ranges[Math.min(active, ranges.length - 1)] ?? null;
  CSS.highlights.set(MATCH, new Highlight(...ranges));
  if (current === null) CSS.highlights.delete(ACTIVE);
  else CSS.highlights.set(ACTIVE, new Highlight(current));
  return current;
}

export function clearMatches(): void {
  if (typeof CSS === 'undefined' || !('highlights' in CSS)) return;
  CSS.highlights.delete(MATCH);
  CSS.highlights.delete(ACTIVE);
}
