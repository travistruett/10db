import {
  request as httpRequest,
  type ClientRequest,
  type IncomingMessage,
  type RequestOptions,
  type ServerResponse,
} from 'node:http';
import { request as httpsRequest } from 'node:https';
import { pipeline } from 'node:stream';
import { SERVER_OPTIONS } from '../listeners';
import { injectIntoHead, pageNonce, pickerScriptTag } from './inject-picker';
import { PathVerdict, previewPathVerdict } from './path-rule';
import { appTarget, proxyRequestHeaders, proxyResponseHeaders } from './rewrite-headers';

export interface PreviewHttpInput {
  /** The project's dev server, a loopback http or https URL. */
  readonly appUrl: string;
  /**
   * The picker script's URL, set for a web session: its HTML pages get the tag as the first child of `<head>`.
   * A shell session leaves it out and its pages pass through untouched.
   */
  readonly pickerSrc?: string | undefined;
  /** The page a browser gets in place of a plain 502 while nothing answers at `appUrl`. */
  readonly noAnswer?: { readonly headers: Readonly<Record<string, string>>; readonly body: string };
}

/** The raw path of a request target, before a URL parser could fold a `..` away. `null` when it is not a path. */
export function rawPathOf(target: string | undefined): string | null {
  if (target === undefined || !target.startsWith('/')) return null;
  const end = target.search(/[?#]/);
  return end === -1 ? target : target.slice(0, end);
}

/**
 * A request to a loopback app URL. A dev server's own certificate is taken as it is: it never leaves this Mac. Each
 * has a connection of its own: an app closes an idle one without a word, and a request sent on it as it closes is
 * lost, which a browser would send again and a proxy can't. On loopback a connection costs next to nothing.
 */
export function requestApp(
  appUrl: string,
  options: Pick<RequestOptions, 'method' | 'path' | 'headers'>,
): ClientRequest {
  const url = new URL(appUrl);
  const secure = url.protocol === 'https:';
  const address = {
    ...options,
    agent: false,
    maxHeaderSize: SERVER_OPTIONS.maxHeaderSize,
    // An IPv6 address comes without brackets.
    host: url.hostname.replace(/^\[|\]$/g, ''),
    port: url.port === '' ? (secure ? 443 : 80) : Number(url.port),
  };
  return secure ? httpsRequest({ ...address, rejectUnauthorized: false }) : httpRequest(address);
}

function plain(res: ServerResponse, status: number, text: string): void {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  res.writeHead(status, {
    'content-type': 'text/plain; charset=utf-8',
    'content-length': text.length,
  });
  res.end(text);
}

function isHtml(contentType: string | undefined): boolean {
  return contentType?.toLowerCase().startsWith('text/html') === true;
}

/**
 * Streams one request to the project's dev server and its answer back. A refused path is a 404 that never
 * reaches the app. A web session's HTML page is read whole so the picker's tag can go first in its head; every
 * other body streams through as it arrives.
 */
export function proxyHttp(
  req: IncomingMessage,
  res: ServerResponse,
  input: PreviewHttpInput,
): void {
  const path = rawPathOf(req.url);
  if (path === null || previewPathVerdict(path) === PathVerdict.Refuse) {
    plain(res, 404, 'Not found');
    return;
  }
  const target = appTarget(input.appUrl);
  const headers = proxyRequestHeaders(req.headers, target, false);
  // An uncompressed page is one the proxy can add the tag to.
  if (input.pickerSrc !== undefined) headers['accept-encoding'] = 'identity';
  // Node frames a body of unknown length by itself only for POST, PUT and PATCH. On any other method it would go out
  // bare, and the app would read it as the next request.
  if (req.headers['transfer-encoding'] !== undefined) headers['transfer-encoding'] = 'chunked';

  const upstream = requestApp(input.appUrl, {
    method: req.method,
    path: req.url,
    headers,
  });
  const pass = (answer: IncomingMessage): void => {
    const status = answer.statusCode ?? 0;
    if (status < 200) throw new RangeError(`the app answered with status ${String(status)}`);
    const out = proxyResponseHeaders(answer.headers, target);
    const contentType = answer.headers['content-type'];
    const encoded = answer.headers['content-encoding'];
    const pickerSrc = input.pickerSrc;
    const injects =
      isHtml(contentType) &&
      (encoded === undefined || encoded === 'identity') &&
      answer.statusCode !== 204 &&
      answer.statusCode !== 304 &&
      req.method !== 'HEAD';
    if (pickerSrc === undefined || !injects) {
      res.writeHead(status, out);
      // An answer the app drops part way ends the client's, which would otherwise wait for the rest.
      pipeline(answer, res, () => undefined);
      return;
    }
    const chunks: Buffer[] = [];
    answer.on('data', (chunk: Buffer) => chunks.push(chunk));
    answer.once('end', () => {
      if (res.destroyed) return;
      const html = Buffer.concat(chunks).toString('utf8');
      const csp = answer.headers['content-security-policy'];
      const tag = pickerScriptTag(
        pickerSrc,
        pageNonce(Array.isArray(csp) ? csp.join(';') : csp, html),
      );
      const body = Buffer.from(injectIntoHead(html, tag), 'utf8');
      delete out['content-length'];
      res.writeHead(status, { ...out, 'content-length': String(body.length) });
      res.end(body);
    });
    answer.once('error', () => {
      res.destroy();
    });
  };
  let answered = false;
  upstream.once('response', (answer) => {
    answered = true;
    try {
      pass(answer);
    } catch {
      // Node refuses to send on what the app sent. Thrown out of an event, that would stop the daemon.
      plain(res, 502, 'The app sent an answer that is not valid HTTP');
    }
  });
  const unanswered = (): void => {
    if (input.noAnswer !== undefined && !res.headersSent) {
      res.writeHead(502, input.noAnswer.headers);
      res.end(input.noAnswer.body);
      return;
    }
    plain(res, 502, 'The app did not answer');
  };
  upstream.once('error', unanswered);
  // An answer Node gives up on, such as an upgrade nobody asked for, closes the request without an error.
  upstream.once('close', () => {
    // The rest of an upload the app will not take is read and dropped, or its sender would wait for good.
    req.unpipe(upstream);
    req.resume();
    if (!answered && !res.headersSent && !res.destroyed) unanswered();
  });
  res.once('close', () => {
    upstream.destroy();
  });
  req.pipe(upstream);
}
