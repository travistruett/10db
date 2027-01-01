// The picker on a reviewer's page: it only reports. The shell holds the notes and the Send; this script
// outlines the element under the pointer while Select is on, takes a press as a pick, badges it with a
// number and tells the shell its tag, text and box. It draws no pill, note or dictation, and builds every node
// from `createElement` and `textContent`, so a page that requires Trusted Types leaves it working. It touches
// none of the page's globals: no React hook, no patched built-ins.
//
// It runs as the first script in the page's head, so its capture listeners come before the page's own, and
// it says `ready` at once. The layer is built the first time something is drawn.

import type { REVIEW_ROUTE_MAX, ReviewPick } from '@10db/contracts';
import { rectOf, selectorOf, textOf } from './element-facts';
import { createReportLayer, place, type ReportLayer } from './overlay';
import { shellChannel } from './shell-channel';

const ROUTE_MAX: typeof REVIEW_ROUTE_MAX = 2_048;
const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
/** Every kind of input that could act on the app while a press is being taken as a pick. */
const SWALLOWED = ['mousedown', 'mouseup', 'click', 'auxclick', 'dblclick', 'contextmenu'] as const;
/** A press that moved further than this was a drag or a scroll. */
const SLOP_PX = 10;
/** How long after a press its click may still come. */
const CLICK_WITHIN_MS = 500;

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
  /** A pick is with the shell, which answers with where Select stands; until then clicks are taken but not picked. */
  let waiting = false;
  let layer: ReportLayer | null = null;
  /** The element under the pointer, whose words are read once. */
  let over: Element | null = null;
  /** A crosshair over the whole page, while Select is on. */
  const aim = new CSSStyleSheet();
  aim.replaceSync('*, *::before, *::after { cursor: crosshair !important; }');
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
      const others = document.adoptedStyleSheets.filter((sheet) => sheet !== aim);
      document.adoptedStyleSheets = selecting ? [...others, aim] : others;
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
      if (element === over) return;
      over = element;
      // A reviewer reads words, not tags: an element without any is only outlined.
      const words = textOf(element);
      tag.textContent = words.length > 40 ? `${words.slice(0, 40)}…` : words;
      tag.style.display = words === '' ? 'none' : '';
    },
    true,
  );
  /** Where the press that is down began. */
  let pressed: { id: number; x: number; y: number } | null = null;
  /** When a press last ended here, as a pick or as a drag: the click that follows belongs to it. */
  let pressedAt = Number.NEGATIVE_INFINITY;
  const settled = (event: Event) => event.timeStamp - pressedAt < CLICK_WITHIN_MS;
  const take = (event: MouseEvent) => {
    pressedAt = event.timeStamp;
    if (waiting) return;
    const element = at(event.clientX, event.clientY);
    if (element !== null) pick(element);
  };
  // Input is kept from the page's own handlers while Select is on, and for the click a pick's press turns into, which
  // may come once the shell has turned Select off.
  const taking = (event: Event) => selecting || settled(event);
  const swallow = (event: Event) => {
    if (!taking(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    // Safari on an iPhone can send a frame the click of a tap and no press before it, so a click with no press is
    // the pick. A click from the keyboard or a script has no place on the page (`detail` 0) and picks nothing.
    if (
      event instanceof MouseEvent &&
      event.type === 'click' &&
      event.detail > 0 &&
      !settled(event)
    )
      take(event);
  };
  for (const name of SWALLOWED)
    window.addEventListener(name, swallow, { capture: true, passive: false });
  // Presses are only stopped, never prevented: WebKit sends no click after a prevented one.
  const hold = (event: Event) => {
    if (taking(event)) event.stopImmediatePropagation();
  };
  window.addEventListener('touchstart', hold, true);
  window.addEventListener('touchend', hold, true);
  // Where there is a press, it is the pick, not its click: WebKit may send none for a tap on what it doesn't take to
  // be clickable, such as a heading or a table row.
  window.addEventListener(
    'pointerdown',
    (event) => {
      hold(event);
      pressed =
        selecting && event.isPrimary && event.button === 0
          ? { id: event.pointerId, x: event.clientX, y: event.clientY }
          : null;
    },
    true,
  );
  window.addEventListener(
    'pointerup',
    (event) => {
      hold(event);
      const from = pressed;
      pressed = null;
      if (!selecting || from?.id !== event.pointerId) return;
      pressedAt = event.timeStamp;
      if (Math.hypot(event.clientX - from.x, event.clientY - from.y) <= SLOP_PX) take(event);
    },
    true,
  );
  window.addEventListener(
    'pointercancel',
    () => {
      pressed = null;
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
