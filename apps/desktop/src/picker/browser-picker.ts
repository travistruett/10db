// The picker on a reviewer's page: it only reports. The shell holds the notes and the Send; this script
// outlines the element under the pointer while Select is on, takes a click as a pick, badges it with a
// number and tells the shell its tag, text and box. It draws no pill, note or dictation, and builds every node
// from `createElement` and `textContent`, so a page that requires Trusted Types leaves it working.

import type { REVIEW_ROUTE_MAX, ReviewPick } from '@10db/contracts';
import { getElementAtPoint, isElementGrabbable } from 'react-grab/primitives';
import { boxOf, describeNow, elementTitle } from './pick';
import { createReportLayer, place } from './overlay';
import { shellChannel } from './shell-channel';

const ROUTE_MAX: typeof REVIEW_ROUTE_MAX = 2_048;
/** A Send holds eight notes, so a page holds no more badges than that. */
const BADGES_MAX = 8;
const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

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
  const ui = createReportLayer();
  const ours = (node: EventTarget | null) => node === ui.host;
  const at = (x: number, y: number) =>
    getElementAtPoint(x, y, {
      filter: (candidate) => !ours(candidate) && isElementGrabbable(candidate),
    });

  const channel = shellChannel(shellOrigin, (message) => {
    if (message.kind === 'select') {
      selecting = message.on;
      if (!selecting) ui.hover.style.display = 'none';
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
    badges.forEach((each, index) => (each.node.textContent = String(index + 1)));
  }

  function placeBadges(): void {
    for (const badge of badges) {
      const r = boxOf(badge.element);
      badge.node.style.left = `${String(r.x)}px`;
      badge.node.style.top = `${String(r.y)}px`;
    }
  }

  function pick(element: Element): void {
    const info = describeNow(element);
    const rect = boxOf(element);
    const id = newId();
    const reply: ReviewPick = {
      selector: info.selector,
      text: info.text,
      tag: info.tag,
      box: rect,
      viewport: {
        width: window.innerWidth,
        height: window.innerHeight,
        dpr: window.devicePixelRatio || 1,
      },
    };
    if (badges.length >= BADGES_MAX) removeBadge(badges[0]?.id ?? '');
    const node = document.createElement('div');
    node.className = 'badge';
    node.textContent = String(badges.length + 1);
    ui.marks.appendChild(node);
    badges.push({ id, element, node });
    placeBadges();
    channel?.post({ v: 1, kind: 'picked', id, route: routeNow(), pick: reply });
  }

  window.addEventListener(
    'pointermove',
    (event) => {
      if (!selecting) return;
      const element = at(event.clientX, event.clientY);
      if (element === null) {
        ui.hover.style.display = 'none';
        return;
      }
      place(ui.hover, boxOf(element));
      ui.hover.style.display = 'block';
      ui.tag.textContent = elementTitle(element);
    },
    true,
  );
  // A click on the page is swallowed whole while Select is on: the page's own handlers never see it.
  const swallow = (event: Event) => {
    if (!selecting) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  for (const name of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'auxclick'])
    window.addEventListener(name, swallow, true);
  window.addEventListener(
    'click',
    (event) => {
      if (!selecting) return;
      swallow(event);
      const element = at(event.clientX, event.clientY);
      if (element !== null) pick(element);
    },
    true,
  );
  window.addEventListener('scroll', placeBadges, true);
  window.addEventListener('resize', placeBadges);

  const route = () => {
    channel.post({ v: 1, kind: 'route', route: routeNow() });
  };
  onRouteChange(route);
  channel.post({ v: 1, kind: 'ready', route: routeNow() });
  route();
}
