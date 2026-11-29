// What the Preview window's picker and the reviewer's picker both read off an element. It imports nothing but
// types, so the reviewer's build can use it without react-grab, which installs React's devtools hook on the page.

import type { PickRect } from '@10db/contracts';

export const rectOf = (element: Element): PickRect => {
  const r = element.getBoundingClientRect();
  return { x: r.left, y: r.top, width: r.width, height: r.height };
};

export const textOf = (element: Element): string => {
  const value = element instanceof HTMLInputElement ? element.value : '';
  return (element.textContent || value).trim().replace(/\s+/g, ' ').slice(0, 200);
};

/** A short name for the element in the hover tag and the chip: its tag and the start of its text. */
export function elementTitle(element: Element): string {
  const text = textOf(element);
  const tag = element.tagName.toLowerCase();
  return text === '' ? tag : `${tag} “${text.length > 28 ? `${text.slice(0, 28)}…` : text}”`;
}

/** A selector for the element: its id when it has one, else tags and positions up from the nearest id. */
export function selectorOf(element: Element): string {
  const parts: string[] = [];
  let node: Element | null = element;
  for (let depth = 0; node !== null && node !== document.documentElement && depth < 8; depth += 1) {
    if (node.id !== '') {
      parts.unshift(`#${CSS.escape(node.id)}`);
      break;
    }
    const tag = node.tagName.toLowerCase();
    const parent: Element | null = node.parentElement;
    const same =
      parent === null ? [] : Array.from(parent.children).filter((c) => c.tagName === node?.tagName);
    parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${String(same.indexOf(node) + 1)})` : tag);
    node = parent;
  }
  return parts.join(' > ').slice(0, 500);
}
