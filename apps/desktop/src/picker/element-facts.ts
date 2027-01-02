// What the Preview window's picker and the reviewer's picker both read off an element. It imports nothing but
// types, so the reviewer's build can use it without react-grab, which installs React's devtools hook on the page.

import type { PickRect } from '@10db/contracts';

export const rectOf = (element: Element): PickRect => {
  const r = element.getBoundingClientRect();
  return { x: r.left, y: r.top, width: r.width, height: r.height };
};

/** The first `max` code units, never ending in half an emoji: the text goes to an agent. */
const startOf = (text: string, max: number): string =>
  text.length <= max ? text : text.slice(0, max).replace(/[\uD800-\uDBFF]$/, '');

const TEXT_MAX = 200;
/** How many elements are looked through for words: a drawing can hold thousands and no word. */
const ELEMENTS_MAX = 2_000;

/**
 * The words the element shows, as they read on the page: `textContent` runs a heading into the count and the
 * button beside it, so each box starts a new word, and what the page hides is left out. It stops at `TEXT_MAX`,
 * since it is read again for every element the pointer crosses.
 */
export const textOf = (element: Element): string => {
  // What someone typed into a password box is never part of a note.
  if (element instanceof HTMLInputElement)
    return element.type === 'password' ? '' : startOf(element.value.trim(), TEXT_MAX);
  let words = '';
  let elements = 0;
  const add = (text: string) => {
    words = (words + text).replace(/\s+/g, ' ').trimStart();
  };
  const read = (node: Node) => {
    for (const child of node.childNodes) {
      if (words.length > TEXT_MAX || elements > ELEMENTS_MAX) return;
      if (child instanceof Text) add(child.data);
      else if (child instanceof HTMLBRElement) add(' ');
      else if (child instanceof Element) {
        elements += 1;
        const { display, visibility } = getComputedStyle(child);
        if (display === 'none' || visibility === 'hidden') continue;
        const box = display !== 'inline' && display !== 'contents';
        if (box) add(' ');
        read(child);
        if (box) add(' ');
      }
    }
  };
  read(element);
  return startOf(words, TEXT_MAX).trim();
};

/** Whether one of a text's lines on the page is where `holds` looks. */
export const textAt = (text: Text, holds: (line: DOMRect) => boolean): boolean => {
  if (text.data.trim() === '') return false;
  const range = document.createRange();
  range.selectNodeContents(text);
  return Array.from(range.getClientRects()).some(holds);
};

/** The words that show in a box on the screen: each text in `root` with the middle of a line inside it. */
export const textIn = (root: Element, box: PickRect): string => {
  const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let words = '';
  while (words.length <= TEXT_MAX && texts.nextNode() !== null) {
    const text = texts.currentNode;
    if (!(text instanceof Text) || text.parentElement === null) continue;
    const inside = textAt(text, (line) => {
      const x = line.left + line.width / 2;
      const y = line.top + line.height / 2;
      return x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;
    });
    if (inside && getComputedStyle(text.parentElement).visibility !== 'hidden')
      words = `${words} ${text.data}`.replace(/\s+/g, ' ').trimStart();
  }
  return startOf(words, TEXT_MAX).trim();
};

/** A short name for the element in the hover tag and the chip: its tag and the start of its text. */
export function elementTitle(element: Element): string {
  const text = textOf(element);
  const tag = element.tagName.toLowerCase();
  return text === '' ? tag : `${tag} “${text.length > 28 ? `${startOf(text, 28)}…` : text}”`;
}

const SELECTOR_MAX = 500;

/**
 * A selector that finds exactly this element: an id counts only when it is the page's one, and the path climbs
 * until `querySelector` returns the element. Null when none is found or it would not fit, never a cut one.
 */
export function selectorOf(element: Element): string | null {
  const parts: string[] = [];
  let node: Element | null = element;
  while (node !== null && node !== document.documentElement) {
    const id = node.id === '' ? null : `#${CSS.escape(node.id)}`;
    if (id !== null && document.querySelectorAll(id).length === 1) parts.unshift(id);
    else {
      const tag = CSS.escape(node.tagName.toLowerCase());
      const parent: Element | null = node.parentElement;
      const current: Element = node;
      const same =
        parent === null
          ? []
          : Array.from(parent.children).filter((c) => c.tagName === current.tagName);
      parts.unshift(
        same.length > 1 ? `${tag}:nth-of-type(${String(same.indexOf(current) + 1)})` : tag,
      );
    }
    const selector = parts.join(' > ');
    try {
      if (document.querySelector(selector) === element)
        return selector.length <= SELECTOR_MAX ? selector : null;
    } catch {
      return null;
    }
    if (id !== null && parts[0] === id) return null;
    node = node.parentElement;
  }
  return null;
}
