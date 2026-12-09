import { titleCase } from '@10db/contracts';

// Workbench setup: the name the builder reads a page by, made from the words of its slug and told
// apart from another page or area of the same name by where the page lives. The area name stays the
// key (lowercase and hyphens); this is the label that sits on it.

const LABEL_MAX = 40;

/** A page to name: the slug it is named from, and the path that shows it. */
export interface NamedPage {
  /** The key it is saved under; a label from the app's nav, when it has one, wins over the words. */
  readonly name: string;
  /** The page's name before a clash made it `name-2`; the words come from it. */
  readonly stem?: string;
  readonly route?: string;
  readonly label?: string;
}

const staticSegments = (route: string): string[] =>
  route.split('/').filter((s) => s !== '' && !s.startsWith('[') && !s.startsWith('('));

/** A label as it is compared: case, hyphens and spaces aside (`Sign-in` is `sign in`). */
const key = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** `base` cut with an ellipsis so that it and `suffix` fit a label. */
function fit(base: string, suffix: string): string {
  const room = LABEL_MAX - suffix.length;
  return `${base.length <= room ? base : `${base.slice(0, Math.max(1, room - 1))}…`}${suffix}`;
}

/**
 * The label each page reads by, in the order given, each at most 40 characters. A name another page
 * or one of `taken` already has is qualified by the route's parent segment (`Knowledge (App)`), and
 * by the route itself (`Knowledge · /app/knowledge`) when that still clashes, then numbered. The page
 * nearer the root keeps the plain name. Pure.
 */
export function pageLabels(pages: readonly NamedPage[], taken: readonly string[]): string[] {
  const claimed = new Set(taken.map(key));
  const depth = (p: NamedPage) => (p.route === undefined ? 0 : staticSegments(p.route).length);
  const order = [...pages].sort((a, b) => depth(a) - depth(b));
  const labels: string[] = [];
  for (const page of order) {
    const base = page.label ?? titleCase(page.stem ?? page.name);
    const parent = page.route === undefined ? undefined : staticSegments(page.route).at(-2);
    const options = [
      fit(base, ''),
      ...(parent === undefined ? [] : [fit(base, ` (${titleCase(parent)})`)]),
      ...(page.route === undefined ? [] : [fit(base, ` · ${page.route}`)]),
    ];
    let chosen =
      options.find((o) => o.length <= LABEL_MAX && !claimed.has(key(o))) ?? fit(base, '');
    for (let n = 2; claimed.has(key(chosen)); n += 1) chosen = fit(base, ` (${String(n)})`);
    claimed.add(key(chosen));
    labels[pages.indexOf(page)] = chosen;
  }
  return labels;
}
