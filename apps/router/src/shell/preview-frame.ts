import type { PickerMessage, ReviewPick, ShellPickerMessage } from '@10db/contracts';
import { V, isAsleepMessage } from './shell-calls';
import { element } from './shell-markup';

// The app's frame, always loaded through `<app origin>/__10db/open?t=<ticket>`. The router's asleep page
// says so with a `postMessage`; one counts only from the frame's window and the app's origin. While asleep
// the frame is hidden and loaded again on each retry; a load that sends no asleep message within a moment
// shows the app again.

const AWAKE_AFTER_MS = 500;

// The frame's messages are the page's own words: the shell believes none of them. Each field is checked here
// before anything uses it, and a message with one wrong is passed over.
const ROUTE_MAX = 2_048;
const ROUTE = /^\/(?![/\\])[\x21-\x7e]*$/;
const PICK_ID = /^[a-z0-9]{6,24}$/;
const COORDINATE = 100_000;

function field(data: object, name: string): unknown {
  return Reflect.get(data, name);
}

function route(value: unknown): string | null {
  return typeof value === 'string' && value.length <= ROUTE_MAX && ROUTE.test(value) ? value : null;
}

function text(value: unknown, max: number): string | null {
  return typeof value === 'string' && value.length <= max ? value : null;
}

function number(value: unknown, min: number, max: number): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
    ? value
    : null;
}

function objectOf(value: unknown): object | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : null;
}

function readRect(value: unknown): ReviewPick['box'] | null {
  const rect = objectOf(value);
  if (rect === null) return null;
  const x = number(field(rect, 'x'), -COORDINATE, COORDINATE);
  const y = number(field(rect, 'y'), -COORDINATE, COORDINATE);
  const width = number(field(rect, 'width'), 0, COORDINATE);
  const height = number(field(rect, 'height'), 0, COORDINATE);
  return x === null || y === null || width === null || height === null
    ? null
    : { x, y, width, height };
}

function readPick(value: unknown): ReviewPick | null {
  const pick = objectOf(value);
  const box = readRect(pick && field(pick, 'box'));
  const drawn = pick && field(pick, 'area');
  const area = drawn === undefined ? undefined : readRect(drawn);
  const viewport = objectOf(pick && field(pick, 'viewport'));
  if (pick === null || box === null || area === null || viewport === null) return null;
  const selector = text(field(pick, 'selector'), 500);
  const words = text(field(pick, 'text'), 200);
  const tag = text(field(pick, 'tag'), 40);
  const vw = number(field(viewport, 'width'), Number.MIN_VALUE, COORDINATE);
  const vh = number(field(viewport, 'height'), Number.MIN_VALUE, COORDINATE);
  const dpr = number(field(viewport, 'dpr'), Number.MIN_VALUE, 16);
  if (
    selector === null ||
    words === null ||
    tag === null ||
    vw === null ||
    vh === null ||
    dpr === null
  )
    return null;
  return {
    selector,
    text: words,
    tag,
    box,
    ...(area === undefined ? {} : { area }),
    viewport: { width: vw, height: vh, dpr },
  };
}

/** The picker's message with every field checked, or null. */
export function readPickerMessage(data: unknown): PickerMessage | null {
  const message = objectOf(data);
  if (message === null || field(message, 'v') !== V) return null;
  const kind = field(message, 'kind');
  const where = route(field(message, 'route'));
  // An empty route tells the shell only that the picker runs. Drop any previous document's path.
  if (kind === 'ready')
    return {
      v: V,
      kind,
      route: where ?? '',
      ...(field(message, 'areas') === true ? { areas: true } : {}),
    };
  if (where === null) return null;
  if (kind === 'route') return { v: V, kind, route: where };
  if (kind !== 'picked') return null;
  const id = field(message, 'id');
  const pick = readPick(field(message, 'pick'));
  if (typeof id !== 'string' || !PICK_ID.test(id) || pick === null) return null;
  return { v: V, kind, id, route: where, pick };
}

/** The id of a `picked` message whose other fields failed, so the page's badge can be dropped. */
function refusedPickId(data: unknown): string | null {
  const message = objectOf(data);
  if (message === null || field(message, 'v') !== V || field(message, 'kind') !== 'picked')
    return null;
  const id = field(message, 'id');
  return typeof id === 'string' && PICK_ID.test(id) ? id : null;
}

export interface FrameEvents {
  /** A checked message from the app's picker. */
  picker(message: PickerMessage): void;
  /** A pick the shell passes over for a field that failed its check: its id, so the badge can be dropped. */
  refused(id: string): void;
  /** The frame finished loading a document. */
  loaded(): void;
}

export interface PreviewFrame {
  open(ticket: string): void;
  readonly asleep: boolean;
  /** Sends the picker a message, to the app's origin only. */
  post(message: ShellPickerMessage): void;
  setBuilder(name: string): void;
  close(): void;
}

export function previewFrame(appOrigin: string, events: FrameEvents): PreviewFrame {
  const frame = element('app', HTMLIFrameElement);
  const asleepBox = element('asleep', HTMLDivElement);
  const asleepText = element('asleep-text', HTMLParagraphElement);
  let attempt = 0;
  let asleepAttempt = -1;
  let asleep = false;

  function setAsleep(value: boolean): void {
    asleep = value;
    frame.hidden = value;
    asleepBox.hidden = !value;
  }

  window.addEventListener('message', (event) => {
    if (event.source !== frame.contentWindow || event.origin !== appOrigin) return;
    if (isAsleepMessage(event.data)) {
      asleepAttempt = attempt;
      setAsleep(true);
      return;
    }
    const picked = readPickerMessage(event.data);
    if (picked !== null) events.picker(picked);
    else {
      const id = refusedPickId(event.data);
      if (id !== null) events.refused(id);
    }
  });

  frame.addEventListener('load', () => {
    const loaded = attempt;
    events.loaded();
    if (!asleep) return;
    window.setTimeout(() => {
      if (asleep && loaded === attempt && asleepAttempt !== loaded) setAsleep(false);
    }, AWAKE_AFTER_MS);
  });

  return {
    open(ticket) {
      attempt += 1;
      frame.src = `${appOrigin}/__10db/open?t=${encodeURIComponent(ticket)}`;
    },
    get asleep() {
      return asleep;
    },
    post(message) {
      frame.contentWindow?.postMessage(message, appOrigin);
    },
    setBuilder(name) {
      asleepText.textContent = `${name}'s Mac is asleep. The preview is back when it is.`;
    },
    close() {
      frame.remove();
      asleepBox.hidden = true;
    },
  };
}
