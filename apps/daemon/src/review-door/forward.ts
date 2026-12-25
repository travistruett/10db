import { request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http';
import { DOOR_REFUSED_HEADER } from '@10db/contracts';
import { adaptAnswerHeaders, asksForDocument } from './adapter';
import {
  DEV_ANSWER_HEADERS,
  ERROR_PAGE,
  PREPARING_PAGE,
  TOO_SLOW_PAGE,
  asAppOrigin,
  asPublicLocation,
  isInnerHeader,
} from './dev-app';
import type { KeptPages, SentRequest } from './kept-pages';
import type { LinkLimits } from './limits';
import { pickerNonce, pickerTagStream } from './picker-tag';
import type { DoorGeneration, DoorLink } from './table';

// The one way a request reaches a shared app: the loopback address and port the table names for the
// generation, with `Host` pinned to the generation's. Nothing in the request names the destination.
// No redirect is followed: a 3xx goes back, with the app's own origin taken out of it. Bodies are streamed both ways,
// never read; only a server error's is left out.

/** How long a page may take before the reviewer sees that it is being made. The router waits four seconds. */
const PAGE_HEAD_MS = 3_000;
/** How long a page may take in all. */
const PAGE_LONGEST_MS = 120_000;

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

/** Removed on the way in besides the hop-by-hop ones: what the edge and the Worker added, or a client says they did. */
const DROPPED_PREFIXES = ['forwarded', 'x-forwarded-', 'cf-', 'x-10db-'];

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
 * The request's headers as the app gets them, without framing: `forward` sets it. With `plainBody`,
 * `Accept-Encoding` is dropped so the page comes back in a form the door can add a tag to.
 */
function inboundHeaders(
  raw: readonly string[],
  host: string,
  publicOrigin: string,
  plainBody: boolean,
): string[] {
  const kept = endToEnd(
    raw,
    (name) =>
      name === 'host' ||
      name === 'content-length' ||
      (plainBody && name === 'accept-encoding') ||
      isInnerHeader(name) ||
      DROPPED_PREFIXES.some((prefix) => name.startsWith(prefix)),
  );
  const out: string[] = ['Host', host];
  for (let i = 0; i + 1 < kept.length; i += 2) {
    const name = kept[i] ?? '';
    let value = kept[i + 1] ?? '';
    const lower = name.toLowerCase();
    if (lower === 'cookie') {
      value = appCookies(value);
      if (value === '') continue;
    } else if (lower === 'origin' || lower === 'referer') {
      value = asAppOrigin(value, publicOrigin, host);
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
function outboundHeaders(raw: readonly string[], generation: DoorGeneration): string[] {
  // The door's mark on its own refusals is never the app's to send.
  const kept = endToEnd(
    raw,
    (name) =>
      name === 'clear-site-data' || name === DOOR_REFUSED_HEADER || DEV_ANSWER_HEADERS.has(name),
  );
  const out: string[] = [];
  const contentCodings: string[] = [];
  for (let i = 0; i + 1 < kept.length; i += 2) {
    const name = kept[i] ?? '';
    const value = kept[i + 1] ?? '';
    const lower = name.toLowerCase();
    if (lower === 'content-encoding') contentCodings.push(value);
    else if (lower === 'location')
      out.push(name, asPublicLocation(value, generation.host, generation.port));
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
function tagNonce(passed: readonly string[], appOrigin: string): string | null {
  const csp: string[] = [];
  let html = false;
  for (let i = 0; i + 1 < passed.length; i += 2) {
    const name = (passed[i] ?? '').toLowerCase();
    const value = passed[i + 1] ?? '';
    if (name === 'content-encoding') return null;
    if (name === 'content-security-policy') csp.push(value);
    if (name === 'content-type') html = /^\s*text\/html\s*(;|$)/i.test(value);
  }
  return html ? pickerNonce(csp, appOrigin) : null;
}

function withoutLength(passed: readonly string[]): string[] {
  return passed.filter((_, i) => (passed[i - (i % 2)] ?? '').toLowerCase() !== 'content-length');
}

/** Sends the request on; its answer waits unread until someone takes `head`. */
function sendOn(
  request: IncomingMessage,
  link: DoorLink,
  generation: DoorGeneration,
  body: { readonly declared: string | undefined; readonly chunked: boolean },
  isPage: boolean,
): SentRequest {
  const headers = inboundHeaders(request.rawHeaders, generation.host, link.appOrigin, isPage);
  if (body.declared !== undefined) headers.push('Content-Length', String(Number(body.declared)));
  if (body.chunked) headers.push('Transfer-Encoding', 'chunked');
  const upstream = httpRequest({
    host: generation.address,
    port: generation.port,
    method: request.method,
    path: request.url,
    headers,
    setHost: false,
    agent: false,
  });
  const head = new Promise<IncomingMessage | null>((resolve) => {
    upstream.on('error', () => {
      resolve(null);
    });
    upstream.on('close', () => {
      resolve(null);
    });
    upstream.on('response', (app: IncomingMessage) => {
      // An answer cut off while it is kept is an error of its own, found when it is read.
      app.on('error', () => undefined);
      resolve(app);
    });
  });
  if (body.chunked || body.declared !== undefined) request.pipe(upstream);
  else {
    request.resume();
    upstream.end();
  }
  return { head, sentAt: performance.now(), destroy: () => upstream.destroy() };
}

export function forward(input: {
  request: IncomingMessage;
  response: ServerResponse;
  link: DoorLink;
  generation: DoorGeneration;
  limits: LinkLimits;
  /** Every answer in flight; this one is in it until the edge's side closes. */
  answers: Set<OpenAnswer>;
  keptPages: KeptPages;
  /** The reviewer's session: a kept page is only ever its own reviewer's. */
  session: string;
  release: () => void;
  log: (message: string) => void;
}): void {
  const { request, response, link, generation, limits, answers, keptPages } = input;
  // The body's framing is set from what Node's parser read, never left to the headers that pass through: Node
  // frames a piped body by default only for some methods, and a body with no framing would be read by the app
  // as a request of its own.
  const declared = request.headers['content-length'];
  const chunked = declared === undefined && request.headers['transfer-encoding'] !== undefined;
  const isPage = asksForDocument(request.headers);
  const mayWait = isPage && request.method === 'GET' && declared === undefined && !chunked;
  const key = JSON.stringify([
    link.label,
    link.epoch,
    generation.number,
    input.session,
    request.url,
    request.headers.cookie,
  ]);
  const sent =
    (mayWait ? keptPages.take(key) : null) ??
    sendOn(request, link, generation, { declared, chunked }, isPage);
  let handedOver = false;
  let closed = false;
  const closing = new Promise<void>((resolve) => {
    response.once('close', () => {
      closed = true;
      resolve();
    });
  });
  const answer: OpenAnswer = {
    link,
    generation,
    end: async () => {
      sent.destroy();
      response.destroy();
      if (!closed) await closing;
    },
  };
  answers.add(answer);
  void closing.then(() => {
    answers.delete(answer);
    if (handedOver) return;
    input.release();
    sent.destroy();
  });

  /** An answer of the door's own in place of the app's: a page where one was asked for, else nothing. */
  const answerOwn = (status: number, page: Buffer | null): void => {
    const body = isPage && request.method !== 'HEAD' ? page : null;
    response.writeHead(status, [
      ...adaptAnswerHeaders([], link),
      ...(body === null ? [] : ['Content-Type', 'text/html; charset=utf-8']),
      'Cache-Control',
      'no-store',
      'Content-Length',
      String(body?.length ?? 0),
    ]);
    response.end(body ?? undefined);
  };

  const late = Symbol('late');
  let timer: NodeJS.Timeout | null = null;
  const lateness = new Promise<typeof late>((resolve) => {
    if (mayWait)
      timer = setTimeout(() => {
        resolve(late);
      }, PAGE_HEAD_MS);
  });
  void Promise.race([sent.head, closing.then(() => null), lateness])
    .then((app) => {
      if (timer !== null) clearTimeout(timer);
      if (closed) return;
      if (app === late) {
        if (performance.now() - sent.sentAt > PAGE_LONGEST_MS) {
          input.log('the app took too long to answer');
          answerOwn(504, TOO_SLOW_PAGE);
          return;
        }
        handedOver = true;
        answers.delete(answer);
        keptPages.keep(key, sent, { link, generation }, input.release);
        answerOwn(200, PREPARING_PAGE);
        return;
      }
      if (app === null || app.destroyed) {
        input.log('the app did not answer');
        answerOwn(502, null);
        return;
      }
      answerWith(app);
    })
    .catch(() => {
      // One request's failure answers that request; it never takes the door down.
      sent.destroy();
      if (closed) return;
      input.log('the answer could not be sent');
      if (response.headersSent) response.destroy();
      else answerOwn(502, null);
    });

  const answerWith = (app: IncomingMessage): void => {
    // A final status is 200-999: a 1xx, 101 among them, or a status Node can't send is a 502.
    const status = app.statusCode ?? 0;
    if (status < 200 || status > 999) {
      app.destroy();
      input.log('the app sent a status that is not a final one');
      answerOwn(502, null);
      return;
    }
    // Nothing of a server error is passed on: a development server's names its source, settings and folders.
    if (status >= 500) {
      app.destroy();
      input.log('the app answered with a server error');
      // The router reads these two as a Mac that is away.
      answerOwn(status === 502 || status === 530 ? 500 : status, ERROR_PAGE);
      return;
    }
    // An answer that says it is longer than the quota left is refused before its head is sent.
    const length = Number(app.headers['content-length'] ?? Number.NaN);
    if (Number.isFinite(length) && length > limits.bytesLeft(link)) {
      app.destroy();
      input.log('the answer is longer than the byte quota left');
      answerOwn(429, null);
      return;
    }
    const passed = outboundHeaders(app.rawHeaders, generation);
    const nonce = isPage && request.method !== 'HEAD' ? tagNonce(passed, link.appOrigin) : null;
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
}
