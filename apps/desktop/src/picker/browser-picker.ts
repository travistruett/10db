// The picker on a reviewer's page: it only reports. The shell holds the notes and the Send; this script
// outlines the element under the pointer while Select is on, takes a click as a pick, badges it with a
// number and tells the shell its tag, text and box. It draws no pill, note or dictation, and builds every node
// from `createElement` and `textContent`, so a page that requires Trusted Types leaves it working. It touches
// none of the page's globals: no React hook, no patched built-ins.
//
// It runs as the first script in the page's head, so its capture listeners come before the page's own, and
// it says `ready` at once. The layer is built the first time something is drawn.

import type { REVIEW_ROUTE_MAX, ReviewPick } from '@10db/contracts';
import { rectOf, elementTitle, selectorOf, textOf } from './element-facts';
import { createReportLayer, place, type ReportLayer } from './overlay';
import { shellChannel } from './shell-channel';

const ROUTE_MAX: typeof REVIEW_ROUTE_MAX = 2_048;
const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
/** Every kind of input that could act on the app while a click is being taken as a pick. */
const SWALLOWED = [
  'pointerdown',
  'pointerup',
  'mousedown',
  'mouseup',
  'auxclick',
  'dblclick',
  'contextmenu',
  'touchstart',
  'touchend',
] as const;

interface Badge {
  id: string;
  element: Element;
  node: HTMLElement;
}

const routeNow = (): string => `${location.pathname}${location.search}`.slice(0, ROUTE_MAX);

function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (byte) => ID_ALPHABET.charAt(byte % ID_ALPHABET.length)).join('');
}

/** Wraps the history calls once, so a client-side route change is seen. */
function onRouteChange(report: () => void): void {
  for (const name of ['pushState', 'replaceState'] as const) {
    const original = history[name].bind(history);
    history[name] = (data, unused, url) => {
      original(data, unused, url);
      report();
    };
  }
  window.addEventListener('popstate', report);
  window.addEventListener('hashchange', report);
}

export function startBrowserPicker(shellOrigin: string): void {
  const badges: Badge[] = [];
  let selecting = false;
  /** A pick is with the shell, which will turn Select off; until it answers, clicks are taken but not picked. */
  let waiting = false;
  let layer: ReportLayer | null = null;
  const ui = (): ReportLayer => (layer ??= createReportLayer());
  /** The element under a point that isn't the layer or the page's root. */
  const at = (x: number, y: number): Element | null =>
    document
      .elementsFromPoint(x, y)
      .find(
        (candidate) =>
          candidate !== layer?.host &&
          candidate !== document.documentElement &&
          candidate !== document.body,
      ) ?? null;

  const channel = shellChannel(shellOrigin, (message) => {
    // Any answer from the shell ends the wait: Select is now what it says, or the pick was refused.
    waiting = false;
    if (message.kind === 'select') {
      selecting = message.on;
      if (!selecting && layer !== null) layer.hover.style.display = 'none';
    } else {
      for (const id of message.ids) removeBadge(id);
    }
  });
  if (channel === null) return;

  function removeBadge(id: string): void {
    const index = badges.findIndex((badge) => badge.id === id);
    const badge = badges[index];
    if (badge === undefined) return;
    badge.node.remove();
    badges.splice(index, 1);
    // Numbers follow what is left.
    badges.forEach((each, position) => {
      each.node.textContent = String(position + 1);
    });
  }

  function placeBadges(): void {
    for (const badge of badges) {
      // An element the app has taken off the page has no box: its rect would read as the top-left corner.
      // The note keeps its pick, so only the badge is hidden.
      badge.node.style.display = badge.element.isConnected ? '' : 'none';
      const r = rectOf(badge.element);
      badge.node.style.left = `${String(r.x)}px`;
      badge.node.style.top = `${String(r.y)}px`;
    }
  }

  function pick(element: Element): void {
    const reply: ReviewPick = {
      // A selector that can't be made exactly falls back to the tag, which is true if not unique.
      selector: selectorOf(element) ?? element.tagName.toLowerCase(),
      text: textOf(element),
      tag: element.tagName.toLowerCase().slice(0, 40),
      box: rectOf(element),
      viewport: {
        width: window.innerWidth,
        height: window.innerHeight,
        dpr: window.devicePixelRatio || 1,
      },
    };
    const id = newId();
    const node = document.createElement('div');
    node.className = 'badge';
    node.textContent = String(badges.length + 1);
    ui().marks.appendChild(node);
    badges.push({ id, element, node });
    placeBadges();
    waiting = true;
    channel?.post({ v: 1, kind: 'picked', id, route: routeNow(), pick: reply });
  }

  window.addEventListener(
    'pointermove',
    (event) => {
      if (!selecting) return;
      const element = at(event.clientX, event.clientY);
      const { hover, tag } = ui();
      if (element === null) {
        hover.style.display = 'none';
        return;
      }
      place(hover, rectOf(element));
      hover.style.display = 'block';
      tag.textContent = elementTitle(element);
    },
    true,
  );
  // Input on the page is swallowed whole while Select is on: the page's own handlers never see it.
  const swallow = (event: Event) => {
    if (!selecting) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  // A touch's `preventDefault` stops the browser sending the click a tap becomes, so a tap would pick nothing:
  // touches are only kept from the page's handlers, and the click that follows is swallowed above.
  const hold = (event: Event) => {
    if (selecting) event.stopImmediatePropagation();
  };
  for (const name of SWALLOWED)
    window.addEventListener(name, name.startsWith('touch') ? hold : swallow, {
      capture: true,
      passive: false,
    });
  window.addEventListener(
    'click',
    (event) => {
      if (!selecting) return;
      swallow(event);
      if (waiting) return;
      const element = at(event.clientX, event.clientY);
      if (element !== null) pick(element);
    },
    true,
  );
  window.addEventListener('scroll', placeBadges, true);
  window.addEventListener('resize', placeBadges);
  // A client-side route change takes picked elements off the page with no scroll or resize, and the app draws
  // after it has changed the address.
  new MutationObserver(() => {
    if (badges.some((badge) => badge.element.isConnected === (badge.node.style.display === 'none')))
      placeBadges();
  }).observe(document.documentElement, { childList: true, subtree: true });

  const route = () => {
    channel.post({ v: 1, kind: 'route', route: routeNow() });
  };
  onRouteChange(route);
  channel.post({ v: 1, kind: 'ready', route: routeNow() });
  route();
}
