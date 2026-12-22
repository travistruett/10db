// A development app opens a socket to its framework's server to hear of changed files, and some frameworks load the
// page again and again when they can't. No socket passes a review link (the door refuses each), and a link's copy
// never changes, so the page is given one that never fails and tells of no change.
//
// Next also sends React's debug data through its socket, and keeps a page still (no clicks, no data) until all of it
// has come. The door hands that one kind of message on as an ordinary answer at the socket's own address, each with
// its length in front (`review-door/debug-data.ts`), and this socket says them to the page.

/** Next's two paths for it, below any asset prefix. */
const NEXT_PATH = /\/_next\/(hmr|webpack-hmr)$/;
/** Vite names its own by protocol, wherever it points: at the page's host, then at the server's own port. */
const VITE_PROTOCOLS: ReadonlySet<string> = new Set(['vite-hmr', 'vite-ping']);
/** How long before the debug data is asked for again, or a page that lost some of it is loaded again. */
const AGAIN_MS = 2_000;
/** The four bytes of a message's length. */
const LENGTH_BYTES = 4;

// `Array.isArray` narrows to `any[]`, and each name is checked below.
const isVite = (protocols: unknown): boolean =>
  (Array.isArray(protocols) ? (protocols as unknown[]) : [protocols]).some(
    (name) => typeof name === 'string' && VITE_PROTOCOLS.has(name),
  );

/** Where the door answers for Next's socket at `url`; null for a socket that is not Next's. */
function nextAddress(url: unknown): URL | null {
  try {
    const at = new URL(String(url), location.href);
    if (at.host !== location.host || !NEXT_PATH.test(at.pathname)) return null;
    at.protocol = location.protocol;
    return at;
  } catch {
    return null;
  }
}

/** A socket that hears nothing and says only what it is given to say. */
class QuietSocket extends EventTarget {
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;
  readonly url: string;
  readonly protocol = '';
  readonly extensions = '';
  readonly bufferedAmount = 0;
  binaryType: BinaryType = 'blob';
  readyState = 0;
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: unknown = null;
  onclose: unknown = null;

  constructor(url: string) {
    super();
    this.url = url;
  }

  send(): void {
    // Nobody is there to hear it.
  }

  close(): void {
    this.readyState = this.CLOSED;
  }

  open(): void {
    if (this.readyState !== this.CONNECTING) return;
    this.readyState = this.OPEN;
    this.onopen?.(new Event('open'));
  }

  say(data: ArrayBuffer): void {
    if (this.readyState === this.OPEN) this.onmessage?.(new MessageEvent('message', { data }));
  }
}

/** Splits an answer into its messages, dropping the empty ones that only keep it open. */
async function eachMessage(
  body: ReadableStream<Uint8Array>,
  take: (message: Uint8Array<ArrayBuffer>) => void,
): Promise<void> {
  const reader = body.getReader();
  let held = new Uint8Array(0);
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    const joined = new Uint8Array(held.length + value.length);
    joined.set(held);
    joined.set(value, held.length);
    let at = 0;
    while (joined.length - at >= LENGTH_BYTES) {
      const length = new DataView(joined.buffer, at).getUint32(0);
      const end = at + LENGTH_BYTES + length;
      if (joined.length < end) break;
      if (length > 0) take(joined.slice(at + LENGTH_BYTES, end));
      at = end;
    }
    held = joined.slice(at);
  }
}

/** Whether a message ends the debug data of request `id`: its type, the id's length and the id, with nothing after. */
function endsDebugData(message: Uint8Array, id: string | null): boolean {
  const length = message[1] ?? 0;
  return message.length === 2 + length && new TextDecoder().decode(message.subarray(2)) === id;
}

/** Says what the door hands on for as long as the page keeps the socket. */
async function follow(socket: QuietSocket, at: URL, ask: typeof fetch): Promise<void> {
  const page = at.searchParams.get('id');
  const heard = { some: false, all: false };
  while (socket.readyState !== socket.CLOSED) {
    try {
      const answer = await ask(at, { cache: 'no-store' });
      // An app without such a socket needs nothing from it.
      if (answer.status === 404) return;
      if (answer.ok && answer.body !== null) {
        socket.open();
        await eachMessage(answer.body, (message) => {
          heard.some = true;
          heard.all ||= endsDebugData(message, page);
          socket.say(message.buffer);
        });
      }
    } catch {
      // The connection broke: asked for again below.
    }
    await new Promise((resolve) => setTimeout(resolve, AGAIN_MS));
    // The app sends a page's data once. A page that lost part of it would stay still for good.
    if (heard.some && !heard.all) {
      location.reload();
      return;
    }
  }
}

/** Gives the page a quiet socket in place of its framework's live reload; every other one is the browser's own. */
export function quietLiveReload(): void {
  const ask = window.fetch.bind(window);
  window.WebSocket = new Proxy(window.WebSocket, {
    construct(target, args: unknown[], newTarget): object {
      const [url, protocols] = args;
      const next = nextAddress(url);
      if (next === null && !isVite(protocols))
        // `Reflect.construct` is typed `any`; what a constructor makes is an object.
        return Reflect.construct(target, args, newTarget) as object;
      const socket = new QuietSocket(String(url));
      if (next !== null) void follow(socket, next, ask);
      return socket;
    },
  });
}
