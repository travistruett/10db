import { request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http';
import { adaptAnswerHeaders } from './adapter';
import type { LinkLimits } from './limits';
import type { DoorGeneration, DoorLink } from './table';

// The one way a request reaches a guest server: `127.0.0.1` at the port the table names for the
// generation, with `Host` pinned to the generation's. Nothing in the request names the destination.
// No redirect is followed: a 3xx goes back as it is. Bodies are streamed both ways, never read.

/** The two review cookies, the router's own; the app's cookies go through. */
const REVIEW_COOKIES = new Set(['__Host-tendb-review', '__Host-tendb-preview']);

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

/** Header names the `Connection` header lists, which are hop-by-hop for this message. */
function connectionNamed(raw: readonly string[]): Set<string> {
  const named = new Set<string>();
  for (let i = 0; i + 1 < raw.length; i += 2) {
    if (raw[i]?.toLowerCase() !== 'connection') continue;
    for (const name of (raw[i + 1] ?? '').split(',')) named.add(name.trim().toLowerCase());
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

/** The request's headers as the guest server gets them. */
export function inboundHeaders(raw: readonly string[], host: string): string[] {
  const kept = endToEnd(
    raw,
    (name) => name === 'host' || DROPPED_PREFIXES.some((prefix) => name.startsWith(prefix)),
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
  const upstream = httpRequest({
    host: '127.0.0.1',
    port: generation.port,
    method: request.method,
    path: request.url,
    headers: inboundHeaders(request.rawHeaders, generation.host),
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
    if (closed) {
      app.destroy();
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
    const headers = adaptAnswerHeaders(
      endToEnd(app.rawHeaders, () => false),
      link,
    );
    response.writeHead(app.statusCode ?? 502, headers);
    app.on('data', (chunk: Buffer) => {
      if (!limits.spend(link, chunk.length)) {
        input.log('the link used its byte quota');
        void answer.end();
        return;
      }
      if (!response.write(chunk)) app.pause();
    });
    response.on('drain', () => app.resume());
    app.once('end', () => response.end());
    app.once('error', () => response.destroy());
  });
  request.pipe(upstream);
}
