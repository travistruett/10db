// The picker on a reviewer's page: it only reports. The shell holds the notes and the Send; this script
// outlines the element under the pointer while Select is on, takes a press as a pick and a mouse's drag as a box
// drawn on the page, badges it with a number and tells the shell its tag, text and box. It draws no pill, note or dictation, and builds every node
// from `createElement` and `textContent`, so a page that requires Trusted Types leaves it working. It touches
// none of the page's globals: no React hook, no patched built-ins.
//
// It runs as the first script in the page's head, so its capture listeners come before the page's own, and
// it says `ready` at once. The layer is built the first time something is drawn.

import type { PickRect, REVIEW_ROUTE_MAX, ReviewPick } from '@10db/contracts';
import { rectOf, selectorOf, textAt, textIn, textOf } from './element-facts';
import { createReportLayer, place, type ReportLayer } from './overlay';
import { shellChannel } from './shell-channel';

const ROUTE_MAX: typeof REVIEW_ROUTE_MAX = 2_048;
const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
/** Every kind of input that could act on the app while a press is being taken as a pick. */
const SWALLOWED = ['mousedown', 'mouseup', 'click', 'auxclick', 'dblclick', 'contextmenu'] as const;
/** A press that moved further than this was a drag or a scroll. */
const SLOP_PX = 10;
/** A drawn box thinner than this was a slip of the hand. */
const AREA_MIN_PX = 6;
/** What a press acts on. An icon or a label inside one is picked as the whole of it. */
const CONTROL = 'a, button, input, select, textarea, label, summary, [role="button"], [role="tab"]';
const PICTURE = 'img, svg, canvas, video';
/** How long after a press its click may still come. */
const CLICK_WITHIN_MS = 500;

interface Badge {
  id: string;
  /** The element picked, or the one a drawn box lies in. */
  element: Element;
  /** The drawn box, in what the element holds, and its outline on the page. */
  area: { box: PickRect; outline: HTMLElement } | null;
  node: HTMLElement;
}

/** How far what the element holds is scrolled. The page's own scroll moves the element itself. */
const scrolled = (element: Element) =>
  element === document.scrollingElement
    ? { left: 0, top: 0 }
    : { left: element.scrollLeft, top: element.scrollTop };

const holds = (r: PickRect, x: number, y: number) =>
  x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height;

/** Whether the element itself draws a word or a picture at the point: a layer that only lies there doesn't. */
function shows(element: Element, x: number, y: number): boolean {
  const { visibility } = getComputedStyle(element);
  if (visibility === 'hidden') return false;
  for (let node: Element | null = element; node !== null; node = node.parentElement)
    if (getComputedStyle(node).opacity === '0') return false;
  if (element.matches(PICTURE)) {
    // A picture over most of the page is its backdrop.
    const r = rectOf(element);
    return r.width * r.height < (window.innerWidth * window.innerHeight) / 2;
  }
  return Array.from(element.childNodes).some(
    (child) =>
      child instanceof Text &&
      textAt(child, (line) =>
        holds({ x: line.left, y: line.top, width: line.width, height: line.height }, x, y),
      ),
  );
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
  /** On only while `at` looks at what the page keeps clicks off. */
  const solid = new CSSStyleSheet({ disabled: true });
  solid.replaceSync('*, *::before, *::after { pointer-events: auto !important; }');
  const ui = (): ReportLayer => (layer ??= createReportLayer());
  /** What lies at a point, the front one first, without the layer and the page's root. */
  const stack = (x: number, y: number): Element[] =>
    document
      .elementsFromPoint(x, y)
      .filter(
        (candidate) =>
          candidate !== layer?.host &&
          candidate !== document.documentElement &&
          candidate !== document.body,
      );
  /**
   * The element under a point. A word or a picture that the page keeps clicks off is what the reviewer sees there,
   * such as a table's "Nothing here yet" laid over its empty rows, so it comes before what would take the click.
   * What lies over a control, such as a field's arrow, is part of the control.
   */
  const at = (x: number, y: number): Element | null => {
    const hit = stack(x, y)[0] ?? null;
    if (hit !== null && hit.closest(CONTROL) !== null) return hit;
    solid.disabled = false;
    const all = stack(x, y);
    solid.disabled = true;
    const front = hit === null ? all : all.slice(0, Math.max(0, all.indexOf(hit)));
    const seen = front.find((candidate) => shows(candidate, x, y));
    return seen === undefined ? hit : (seen.closest(CONTROL) ?? seen);
  };

  const channel = shellChannel(shellOrigin, (message) => {
    // Any answer from the shell ends the wait: Select is now what it says, or the pick was refused.
    waiting = false;
    if (message.kind === 'select') {
      selecting = message.on;
      if (!selecting && layer !== null) {
        layer.hover.style.display = 'none';
        layer.marquee.style.display = 'none';
      }
      const others = document.adoptedStyleSheets.filter(
        (sheet) => sheet !== aim && sheet !== solid,
      );
      document.adoptedStyleSheets = selecting ? [...others, aim, solid] : others;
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
    badge.area?.outline.remove();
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
      const shown = badge.element.isConnected ? '' : 'none';
      badge.node.style.display = shown;
      const r = rectOf(badge.element);
      if (badge.area !== null) {
        const { box, outline } = badge.area;
        const gone = scrolled(badge.element);
        r.x += box.x - gone.left;
        r.y += box.y - gone.top;
        outline.style.display = shown;
        place(outline, { ...r, width: box.width, height: box.height });
      }
      badge.node.style.left = `${String(r.x)}px`;
      badge.node.style.top = `${String(r.y)}px`;
    }
  }

  /** Picks an element, or the box drawn in it. */
  function pick(element: Element, drawn: PickRect | null): void {
    const r = rectOf(element);
    const gone = scrolled(element);
    const area =
      drawn === null
        ? null
        : { ...drawn, x: drawn.x - r.x + gone.left, y: drawn.y - r.y + gone.top };
    const reply: ReviewPick = {
      // A selector that can't be made exactly falls back to the tag, which is true if not unique.
      selector: selectorOf(element) ?? element.tagName.toLowerCase(),
      text: drawn === null ? textOf(element) : textIn(element, drawn),
      tag: element.tagName.toLowerCase().slice(0, 40),
      box: drawn ?? r,
      ...(area === null ? {} : { area }),
      viewport: {
        width: window.innerWidth,
        height: window.innerHeight,
        dpr: window.devicePixelRatio || 1,
      },
    };
    const id = newId();
    const mark = (className: string) => {
      const node = document.createElement('div');
      node.className = className;
      return ui().marks.appendChild(node);
    };
    const outline = area === null ? null : { box: area, outline: mark('box group') };
    const node = mark('badge');
    node.textContent = String(badges.length + 1);
    badges.push({ id, element, area: outline, node });
    placeBadges();
    waiting = true;
    channel?.post({ v: 1, kind: 'picked', id, route: routeNow(), pick: reply });
  }

  /** Where the press that is down began. Only a mouse draws: a finger's drag scrolls the page. */
  let pressed: { id: number; x: number; y: number; draws: boolean; gaveUp: boolean } | null = null;
  /** The box a drag has drawn so far, inside what the window shows. */
  let drawn: PickRect | null = null;
  const undraw = () => {
    drawn = null;
    if (layer !== null) layer.marquee.style.display = 'none';
  };
  const boxTo = (from: { x: number; y: number }, event: MouseEvent): PickRect => {
    const x = Math.min(Math.max(event.clientX, 0), window.innerWidth);
    const y = Math.min(Math.max(event.clientY, 0), window.innerHeight);
    return {
      x: Math.min(from.x, x),
      y: Math.min(from.y, y),
      width: Math.abs(x - from.x),
      height: Math.abs(y - from.y),
    };
  };
  const moved = (from: { x: number; y: number }, event: MouseEvent) =>
    Math.hypot(event.clientX - from.x, event.clientY - from.y) > SLOP_PX;
  /** The smallest element round a box, from what lies in its middle out. */
  const holderOf = (box: PickRect): Element => {
    let element = at(box.x + box.width / 2, box.y + box.height / 2);
    while (element !== null) {
      const r = rectOf(element);
      if (holds(r, box.x, box.y) && holds(r, box.x + box.width, box.y + box.height)) return element;
      element = element.parentElement;
    }
    return document.documentElement;
  };

  window.addEventListener(
    'pointermove',
    (event) => {
      if (!selecting) return;
      const { hover, tag, marquee } = ui();
      // The release can be lost, to a menu or another app: no button is down, so the press is over.
      if (event.pointerType === 'mouse' && event.buttons === 0 && pressed !== null) {
        pressed = null;
        undraw();
      }
      if (pressed !== null) {
        if (!pressed.draws || (drawn === null && !moved(pressed, event))) return;
        drawn = boxTo(pressed, event);
        hover.style.display = 'none';
        marquee.style.display = 'block';
        place(marquee, drawn);
        return;
      }
      const element = at(event.clientX, event.clientY);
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
  /** When a press last ended here, as a pick or as a drag: the click that follows belongs to it. */
  let pressedAt = Number.NEGATIVE_INFINITY;
  const settled = (event: Event) => event.timeStamp - pressedAt < CLICK_WITHIN_MS;
  const take = (event: MouseEvent) => {
    pressedAt = event.timeStamp;
    if (waiting) return;
    const element = at(event.clientX, event.clientY);
    if (element !== null) pick(element, null);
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
      undraw();
      pressed =
        selecting && event.isPrimary && event.button === 0
          ? {
              id: event.pointerId,
              x: event.clientX,
              y: event.clientY,
              draws: event.pointerType === 'mouse',
              gaveUp: false,
            }
          : null;
    },
    true,
  );
  window.addEventListener(
    'pointerup',
    (event) => {
      hold(event);
      const from = pressed;
      const box = drawn;
      pressed = null;
      undraw();
      if (from?.id !== event.pointerId) return;
      // Select may have been turned off mid-press: what the release turns into is still not the app's.
      pressedAt = event.timeStamp;
      if (!selecting || from.gaveUp) return;
      if (box === null) {
        if (!moved(from, event)) take(event);
      } else if (!waiting && box.width >= AREA_MIN_PX && box.height >= AREA_MIN_PX)
        pick(holderOf(box), box);
    },
    true,
  );
  window.addEventListener(
    'pointercancel',
    () => {
      pressed = null;
      undraw();
    },
    true,
  );
  // Escape gives up the box being drawn, as it does a screenshot's: the release that follows picks nothing.
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape' || pressed === null || drawn === null) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      pressed.draws = false;
      pressed.gaveUp = true;
      undraw();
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
  channel.post({ v: 1, kind: 'ready', route: routeNow(), areas: true });
  route();
}
