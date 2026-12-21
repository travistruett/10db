// Draws the find bar's matches over the text a mounted article shows, with the CSS Custom Highlight
// API: no markup is added, so markdown, code blocks and links keep their own elements.

const MATCH = 'find-match';
const ACTIVE = 'find-active';
/** Marks text the page keeps for assistive technology only, such as an article's speaker heading. */
export const FIND_SKIP_ATTRIBUTE = 'data-find-skip';

/** Every case-insensitive occurrence of `query` in the text nodes of `root`, in document order. */
export function textRanges(root: Element, query: string): Range[] {
  if (query === '') return [];
  // Matched on the text as it is, so an offset never comes from a lowercased copy of another length.
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
  const ranges: Range[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (node.parentElement?.closest(`[${FIND_SKIP_ATTRIBUTE}]`) != null) continue;
    for (const found of (node.textContent ?? '').matchAll(pattern)) {
      const range = document.createRange();
      range.setStart(node, found.index);
      range.setEnd(node, found.index + found[0].length);
      ranges.push(range);
    }
  }
  return ranges;
}

const supported = (): boolean => typeof CSS !== 'undefined' && 'highlights' in CSS;

/** Whoever painted last; a list clears only its own paint. */
let painter: object | null = null;

/** Paints `ranges`, with `active` more strongly. */
export function paintMatches(owner: object, ranges: readonly Range[], active: Range | null): void {
  if (!supported()) return;
  painter = owner;
  CSS.highlights.set(MATCH, new Highlight(...ranges));
  if (active === null) CSS.highlights.delete(ACTIVE);
  else CSS.highlights.set(ACTIVE, new Highlight(active));
}

/** Takes down what `owner` painted; another list's paint stays. */
export function clearMatches(owner: object): void {
  if (!supported() || painter !== owner) return;
  painter = null;
  CSS.highlights.delete(MATCH);
  CSS.highlights.delete(ACTIVE);
}
