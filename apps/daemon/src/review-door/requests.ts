import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import {
  DOOR_NO_LINK,
  DOOR_REFUSED_HEADER,
  REVIEW_V,
  type DoorFrame,
  type DoorHello,
} from '@10db/contracts';
import { FIXED_HEADERS, adaptAnswerHeaders, injectsPicker, refusesServiceWorker } from './adapter';
import { debugDataTarget, sendDebugData } from './debug-data';
import { devToolRefusal, ownOrigins } from './dev-app';
import { forward, type OpenAnswer } from './forward';
import type { KeptPages } from './kept-pages';
import type { LinkLimits } from './limits';
import { checkSignature } from './signature';
import type { DoorGeneration, DoorLink, DoorTable } from './table';

// How the door answers what reaches its socket. Before the signature: an absolute-form target, a
// `CONNECT` and an `Upgrade` are refused. After it: the door's own `/__10db/` paths, else a link's
// request forwarded to its generation. A refusal's reason is logged with a random correlation id and
// never sent; the log holds no path, cookie or header value.

export interface DoorState {
  readonly key: Buffer;
  readonly table: DoorTable | null;
  readonly limits: LinkLimits;
  readonly answers: Set<OpenAnswer>;
  readonly keptPages: KeptPages;
  /** A signed `POST /__10db/mail` came in. */
  mail(): void;
  /** The picker's file from the door's folder, read once per run; null when the folder has none. */
  picker(): Buffer | null;
}

const OWN_PREFIX = '/__10db/';
const UNRESERVED = /^[A-Za-z0-9._~-]$/;

/**
 * The path a guest server would take the target for: unreserved characters' escapes decoded,
 * repeated slashes collapsed and dot segments resolved, case kept. The door's own paths match only
 * this, so no other spelling of one reaches the app as the door's, or the door as the app's.
 */
export function resolvedPath(target: string): string {
  const raw = target.split('?')[0] ?? target;
  const decoded = raw.replace(/%([0-9A-Fa-f]{2})/g, (escape, hex: string) => {
    const char = String.fromCharCode(Number.parseInt(hex, 16));
    return UNRESERVED.test(char) ? char : escape;
  });
  const segments: string[] = [];
  const parts = decoded.split('/').slice(1);
  parts.forEach((part, index) => {
    const last = index === parts.length - 1;
    if (part === '..') segments.pop();
    if (part === '.' || part === '..') {
      if (last) segments.push('');
      return;
    }
    if (part === '' && !last) return;
    segments.push(part);
  });
  return `/${segments.join('/')}`;
}

const correlationId = (): string => randomBytes(6).toString('hex');

function log(id: string, message: string): void {
  process.stderr.write(`review door: ${id} ${message}\n`);
}

function fixed(): string[] {
  return FIXED_HEADERS.flatMap(([name, value]) => [name, value]);
}

/** A 401 is always the door's refusal of a frame, so it carries the mark the router reads. */
function refuse(response: ServerResponse, id: string, status: number, reason: string): void {
  log(id, `refused ${String(status)}: ${reason}`);
  const mark = status === 401 ? [DOOR_REFUSED_HEADER, '1'] : [];
  response.writeHead(status, [...fixed(), ...mark, 'Content-Length', '0']);
  response.end();
}

/** A raw refusal on a socket Node has handed over (`CONNECT`, `Upgrade`). */
function refuseSocket(socket: Duplex, status: number, text: string, reason: string): void {
  log(correlationId(), `refused ${String(status)}: ${reason}`);
  const head = [`HTTP/1.1 ${String(status)} ${text}`, 'Connection: close', 'Content-Length: 0'];
  for (const [name, value] of FIXED_HEADERS) head.push(`${name}: ${value}`);
  socket.on('error', () => undefined);
  socket.end(`${head.join('\r\n')}\r\n\r\n`);
}

export function refuseConnect(socket: Duplex): void {
  refuseSocket(socket, 405, 'Method Not Allowed', 'CONNECT');
}

/** No WebSocket in the first version: `cloudflared` can't upgrade to a Unix-socket origin. */
export function refuseUpgrade(socket: Duplex): void {
  refuseSocket(socket, 501, 'Not Implemented', 'an upgrade');
}

type LinkCheck =
  | { ok: true; link: DoorLink; generation: DoorGeneration | null }
  | { ok: false; reason: string };

/** The frame's link in the table, at its epoch and unexpired, with its generation when asked. */
function linkOf(table: DoorTable | null, frame: DoorFrame, needsGeneration: boolean): LinkCheck {
  if (frame.label === DOOR_NO_LINK) return { ok: false, reason: 'no link named' };
  const link = table?.links.find((candidate) => candidate.label === frame.label);
  if (link === undefined) return { ok: false, reason: 'a label not in the table' };
  if (link.epoch !== frame.epoch) return { ok: false, reason: 'another epoch' };
  if (Date.parse(link.expiresAt) <= Date.now()) return { ok: false, reason: 'the link expired' };
  if (!needsGeneration) return { ok: true, link, generation: null };
  const generation = link.generations.find((g) => g.number === frame.generation);
  if (generation === undefined) return { ok: false, reason: 'a generation not in the table' };
  return { ok: true, link, generation };
}

const isNoLink = (frame: DoorFrame): boolean =>
  frame.label === DOOR_NO_LINK &&
  frame.epoch === 0 &&
  frame.generation === 0 &&
  frame.session === DOOR_NO_LINK;

/** `GET hello`, `POST mail`, `GET open` and `GET picker.js`; anything else under `/__10db/` is not found. */
function ownPath(
  state: DoorState,
  id: string,
  frame: DoorFrame,
  path: string,
  response: ServerResponse,
): void {
  if (path === '/__10db/hello' && frame.method === 'GET') {
    if (!isNoLink(frame)) {
      const check = linkOf(state.table, frame, false);
      if (!check.ok) {
        refuse(response, id, 401, `hello: ${check.reason}`);
        return;
      }
    }
    const hello: DoorHello = { v: REVIEW_V, now: Math.floor(Date.now() / 1000) };
    response.writeHead(200, [
      ...fixed(),
      'Content-Type',
      'application/json',
      'Cache-Control',
      'no-store',
    ]);
    response.end(JSON.stringify(hello));
    return;
  }
  if (path === '/__10db/mail' && frame.method === 'POST') {
    if (!isNoLink(frame)) {
      refuse(response, id, 401, 'mail for a link');
      return;
    }
    state.mail();
    response.writeHead(204, fixed());
    response.end();
    return;
  }
  if (path === '/__10db/open' && frame.method === 'GET') {
    const check = linkOf(state.table, frame, true);
    if (!check.ok || check.generation === null) {
      refuse(response, id, 401, `open: ${check.ok ? 'no generation' : check.reason}`);
      return;
    }
    const headers = [...fixed(), 'Location', check.generation.route, 'Cache-Control', 'no-store'];
    for (const cookie of check.generation.cookies) headers.push('Set-Cookie', cookie);
    response.writeHead(302, headers);
    response.end();
    return;
  }
  if (path === '/__10db/picker.js' && frame.method === 'GET') {
    const check = linkOf(state.table, frame, true);
    if (!check.ok || check.generation === null) {
      refuse(response, id, 401, `picker: ${check.ok ? 'no generation' : check.reason}`);
      return;
    }
    const file = state.picker();
    if (file === null) {
      refuse(response, id, 404, 'no picker file');
      return;
    }
    // Every page carries the script, which also keeps the page still; only a link that takes picks names a shell.
    const shellOrigin = injectsPicker(check.link) ? check.link.shellOrigin : null;
    const told = {
      v: REVIEW_V,
      shellOrigin,
      ownOrigins: ownOrigins(check.generation.host, check.generation.port),
    };
    const prefix = `const __tendbReview = ${JSON.stringify(told)};\n`;
    const body = Buffer.concat([Buffer.from(prefix), file]);
    if (!state.limits.spend(check.link, body.length)) {
      refuse(response, id, 429, 'the byte quota is used');
      return;
    }
    response.writeHead(200, [
      ...fixed(),
      'Content-Type',
      'text/javascript; charset=utf-8',
      'Cache-Control',
      'no-store',
      'Content-Length',
      String(body.length),
    ]);
    response.end(body);
    return;
  }
  refuse(response, id, 404, 'an own path it does not serve');
}

export function answerRequest(
  state: DoorState,
  request: IncomingMessage,
  response: ServerResponse,
): void {
  const id = correlationId();
  const target = request.url ?? '';
  // Only origin-form reaches the signature: an absolute-form target or `*` names no path here.
  if (!target.startsWith('/')) {
    refuse(response, id, 400, 'not an origin-form target');
    return;
  }
  if (request.headers.upgrade !== undefined) {
    refuse(response, id, 501, 'an upgrade');
    return;
  }
  // A length past what a number holds exactly would reach the guest as another length.
  const length = request.headers['content-length'];
  if (length !== undefined && !(/^\d+$/.test(length) && Number.isSafeInteger(Number(length)))) {
    refuse(response, id, 400, 'a Content-Length that is not a safe integer');
    return;
  }
  const signed = checkSignature({
    method: request.method,
    target,
    headers: request.headers,
    key: state.key,
    now: Math.floor(Date.now() / 1000),
  });
  if (!signed.ok) {
    refuse(response, id, 401, signed.reason);
    return;
  }
  const { frame } = signed;
  const path = resolvedPath(target);
  // The body of a request the door answers itself is never read.
  if (path.startsWith(OWN_PREFIX)) {
    request.resume();
    ownPath(state, id, frame, path, response);
    return;
  }
  const check = linkOf(state.table, frame, true);
  if (!check.ok || check.generation === null) {
    refuse(response, id, 401, check.ok ? 'no generation' : check.reason);
    return;
  }
  const { link, generation } = check;
  const debugData = debugDataTarget(request.method, path, target);
  const kept = refusesServiceWorker(request.headers, link)
    ? 'a service-worker script'
    : debugData === null
      ? devToolRefusal(target, generation.folder)
      : null;
  if (kept !== null) {
    log(id, `refused 404: ${kept}`);
    request.resume();
    response.writeHead(404, [...adaptAnswerHeaders([], link), 'Content-Length', '0']);
    response.end();
    return;
  }
  if (state.limits.bytesLeft(link) === 0) {
    refuse(response, id, 429, 'the byte quota is used');
    return;
  }
  const release = state.limits.open(link);
  if (release === null) {
    refuse(response, id, 429, 'the link holds its connections');
    return;
  }
  const answering = {
    request,
    response,
    link,
    generation,
    limits: state.limits,
    answers: state.answers,
    release,
    log: (message: string) => {
      log(id, message);
    },
  };
  if (debugData !== null) sendDebugData({ ...answering, target: debugData });
  else forward({ ...answering, keptPages: state.keptPages, session: frame.session });
}
