import { request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http';
import { DOOR_REFUSED_HEADER } from '@10db/contracts';
import { adaptAnswerHeaders, asksForDocument, injectsPicker } from './adapter';
import { pickerNonce, pickerTagStream } from './picker-tag';
import type { LinkLimits } from './limits';
import type { DoorGeneration, DoorLink } from './table';

// The one way a request reaches a shared app: the loopback address and port the table names for the
// generation, with `Host` pinned to the generation's. Nothing in the request names the destination.
// No redirect is followed: a 3xx goes back as it is. Bodies are streamed both ways, never read.

/** The two review cookies, the router's own; the app's cookies go through. */
const REVIEW_COOKIES = new Set(['__Host-tendb-review', '__Host-tendb-preview']);
/** Lowercased: a browser matches the `__Host-` prefix in any case. */
const REVIEW_COOKIE_PREFIX = '__host-tendb-';

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-connection',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

/** Removed on the way in besides the hop-by-hop ones: what the edge and the Worker added. */
const DROPPED_PREFIXES = ['x-forwarded-', 'cf-', 'x-10db-'];

/** An answer streaming from a guest server to the edge. */
export interface OpenAnswer {
  readonly link: DoorLink;
  readonly generation: DoorGeneration;
  /** Destroys both sides; resolves once the edge's side is closed. */
  end(): Promise<void>;
}

/** The message's framing, which a `Connection` header can't make hop-by-hop. */
const FRAMING = new Set(['content-length', 'transfer-encoding']);

/** Header names the `Connection` header lists, which are hop-by-hop for this message. */
function connectionNamed(raw: readonly string[]): Set<string> {
  const named = new Set<string>();
  for (let i = 0; i + 1 < raw.length; i += 2) {
    if (raw[i]?.toLowerCase() !== 'connection') continue;
    for (const name of (raw[i + 1] ?? '').split(',')) {
      const lower = name.trim().toLowerCase();
      if (!FRAMING.has(lower)) named.add(lower);
    }
  }
  return named;
}

/** `raw` as `[name, value, …]` without the hop-by-hop headers. */
function endToEnd(raw: readonly string[], drop: (name: string) => boolean): string[] {
  const named = connectionNamed(raw);
  const out: string[] = [];
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const name = raw[i] ?? '';
    const lower = name.toLowerCase();
    if (HOP_BY_HOP.has(lower) || named.has(lower) || drop(lower)) continue;
    out.push(name, raw[i + 1] ?? '');
  }
  return out;
}

/** A `Cookie` value without the review cookies; empty when nothing else is left. */
function appCookies(value: string): string {
  return value
    .split(';')
    .map((part) => part.trim())
    .filter((part) => {
      const at = part.indexOf('=');
      return part !== '' && !REVIEW_COOKIES.has((at < 0 ? part : part.slice(0, at)).trim());
    })
    .join('; ');
}

/**
 * The request's headers as the guest server gets them, without framing: `forward` sets it. With
 * `plainBody`, `Accept-Encoding` is dropped so the page comes back in a form the door can add a tag to.
 */
export function inboundHeaders(raw: readonly string[], host: string, plainBody = false): string[] {
  const kept = endToEnd(
    raw,
    (name) =>
      name === 'host' ||
      name === 'content-length' ||
      (plainBody && name === 'accept-encoding') ||
      DROPPED_PREFIXES.some((prefix) => name.startsWith(prefix)),
  );
  const out: string[] = ['Host', host];
  for (let i = 0; i + 1 < kept.length; i += 2) {
    const name = kept[i] ?? '';
    let value = kept[i + 1] ?? '';
    if (name.toLowerCase() === 'cookie') {
      value = appCookies(value);
      if (value === '') continue;
    }
    out.push(name, value);
  }
  return out;
}

/**
 * A `Set-Cookie` value the app may send: none of the router's, and none with a `Domain`. A pair that
 * holds the prefix anywhere is dropped: a browser reads a nameless `=__Host-tendb-review=x` as that
 * cookie.
 */
function appSetCookie(value: string): string | null {
  const [pair = '', ...attributes] = value.split(';');
  if (pair.toLowerCase().includes(REVIEW_COOKIE_PREFIX)) return null;
  const kept = attributes.filter((attribute) => {
    const [attributeName = ''] = attribute.split('=');
    return attributeName.trim().toLowerCase() !== 'domain';
  });
  return [pair, ...kept].join(';');
}

/**
 * The app's answer headers as the edge gets them. The app can't set or clear the router's cookies,
 * reach other hosts with a `Domain` cookie, or sign the reviewer out with `Clear-Site-Data`.
 */
export function outboundHeaders(raw: readonly string[]): string[] {
  // The door's mark on its own refusals is never the app's to send.
  const kept = endToEnd(raw, (name) => name === 'clear-site-data' || name === DOOR_REFUSED_HEADER);
  const out: string[] = [];
  const contentCodings: string[] = [];
  for (let i = 0; i + 1 < kept.length; i += 2) {
    const name = kept[i] ?? '';
    const value = kept[i + 1] ?? '';
    const lower = name.toLowerCase();
    if (lower === 'content-encoding') contentCodings.push(value);
    else if (lower !== 'set-cookie') out.push(name, value);
    else {
      const cookie = appSetCookie(value);
      if (cookie !== null) out.push(name, cookie);
    }
  }
  contentCodings.push(...transferCodings(raw));
  if (contentCodings.length > 0) out.push('Content-Encoding', contentCodings.join(', '));
  return out;
}

/**
 * The codings of the app's `Transfer-Encoding` other than `chunked`, such as the `gzip` of
 * `gzip, chunked`. Node takes the chunks off but leaves the body coded, and `cloudflared` takes no
 * transfer coding but `chunked`, so they go on as `Content-Encoding`, which a browser undoes.
 */
function transferCodings(raw: readonly string[]): string[] {
  const codings: string[] = [];
  for (let i = 0; i + 1 < raw.length; i += 2) {
    if (raw[i]?.toLowerCase() !== 'transfer-encoding') continue;
    for (const coding of (raw[i + 1] ?? '').split(',')) {
      const lower = coding.trim().toLowerCase();
      if (lower !== '' && lower !== 'chunked' && lower !== 'identity') codings.push(lower);
    }
  }
  return codings;
}

/** The nonce for the picker's tag when this answer is an uncoded HTML page, else null. */
function tagNonce(passed: readonly string[]): string | null {
  const csp: string[] = [];
  let html = false;
  for (let i = 0; i + 1 < passed.length; i += 2) {
    const name = (passed[i] ?? '').toLowerCase();
    const value = passed[i + 1] ?? '';
    if (name === 'content-encoding') return null;
    if (name === 'content-security-policy') csp.push(value);
    if (name === 'content-type') html = /^\s*text\/html\s*(;|$)/i.test(value);
  }
  return html ? pickerNonce(csp) : null;
}

function withoutLength(passed: readonly string[]): string[] {
  return passed.filter((_, i) => (passed[i - (i % 2)] ?? '').toLowerCase() !== 'content-length');
}

export function forward(input: {
  request: IncomingMessage;
  response: ServerResponse;
  link: DoorLink;
  generation: DoorGeneration;
  limits: LinkLimits;
  /** Every answer in flight; this one is in it until the edge's side closes. */
  answers: Set<OpenAnswer>;
  release: () => void;
  log: (message: string) => void;
}): void {
  const { request, response, link, generation, limits, answers } = input;
  let closed = false;
  const closing = new Promise<void>((resolve) => {
    response.once('close', () => {
      closed = true;
      resolve();
    });
  });
  // The body's framing is set here from what Node's parser read, never left to the headers that
  // pass through: Node frames a piped body by default only for some methods, and a body with no
  // framing would be read by the guest as a request of its own.
  const declared = request.headers['content-length'];
  const sized = declared !== undefined;
  const chunked = !sized && request.headers['transfer-encoding'] !== undefined;
  const inject = injectsPicker(link);
  const headers = inboundHeaders(
    request.rawHeaders,
    generation.host,
    inject && asksForDocument(request.headers),
  );
  if (sized) headers.push('Content-Length', String(Number(declared)));
  if (chunked) headers.push('Transfer-Encoding', 'chunked');
  const upstream = httpRequest({
    host: generation.address,
    port: generation.port,
    method: request.method,
    path: request.url,
    headers,
    setHost: false,
    agent: false,
  });
  const answer: OpenAnswer = {
    link,
    generation,
    end: async () => {
      upstream.destroy();
      response.destroy();
      if (!closed) await closing;
    },
  };
  answers.add(answer);
  void closing.then(() => {
    answers.delete(answer);
    input.release();
    upstream.destroy();
  });

  upstream.on('error', () => {
    if (closed) return;
    if (response.headersSent) {
      response.destroy();
      return;
    }
    input.log('the guest server did not answer');
    response.writeHead(502, adaptAnswerHeaders([], link));
    response.end();
  });
  upstream.on('response', (app: IncomingMessage) => {
    try {
      answerWith(app);
    } catch {
      // One request's failure answers that request; it never takes the door down.
      app.destroy();
      if (closed) return;
      input.log('the answer could not be sent');
      if (response.headersSent) response.destroy();
      else {
        response.writeHead(502, adaptAnswerHeaders([], link));
        response.end();
      }
    }
  });
  const answerWith = (app: IncomingMessage): void => {
    if (closed) {
      app.destroy();
      return;
    }
    // A final status is 200-999: a 1xx, 101 among them, or a status Node can't send is a 502.
    const status = app.statusCode ?? 0;
    if (status < 200 || status > 999) {
      app.destroy();
      input.log('the guest server sent a status that is not a final one');
      response.writeHead(502, [...adaptAnswerHeaders([], link), 'Content-Length', '0']);
      response.end();
      return;
    }
    // An answer that says it is longer than the quota left is refused before its head is sent.
    const length = Number(app.headers['content-length'] ?? Number.NaN);
    if (Number.isFinite(length) && length > limits.bytesLeft(link)) {
      app.destroy();
      input.log('the answer is longer than the byte quota left');
      response.writeHead(429, [...adaptAnswerHeaders([], link), 'Content-Length', '0']);
      response.end();
      return;
    }
    const passed = outboundHeaders(app.rawHeaders);
    const nonce = inject && request.method === 'GET' && status === 200 ? tagNonce(passed) : null;
    // The tag changes the body's length, so the answer goes chunked.
    const headers = adaptAnswerHeaders(nonce === null ? passed : withoutLength(passed), link, true);
    response.writeHead(status, headers);
    const tagging = nonce === null ? null : pickerTagStream(nonce);
    tagging?.pipe(response);
    const sink = tagging ?? response;
    app.on('data', (chunk: Buffer) => {
      if (!limits.spend(link, chunk.length)) {
        input.log('the link used its byte quota');
        void answer.end();
        return;
      }
      if (!sink.write(chunk)) app.pause();
    });
    sink.on('drain', () => app.resume());
    app.once('end', () => sink.end());
    app.once('error', () => response.destroy());
  };
  if (chunked || sized) request.pipe(upstream);
  else {
    request.resume();
    upstream.end();
  }
}
