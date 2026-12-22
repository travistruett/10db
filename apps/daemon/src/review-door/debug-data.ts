import type { IncomingMessage, ServerResponse } from 'node:http';
import { WebSocket } from 'ws';
import { adaptAnswerHeaders } from './adapter';
import { createRowBlanker } from './blank-debug-rows';
import type { OpenAnswer } from './forward';
import type { LinkLimits } from './limits';
import type { DoorGeneration, DoorLink } from './table';

// Next's development server sends React's debug data for a page over its live-reload socket, and the page stays
// still until it has all come. No socket passes a link, so the door opens that socket itself and hands on this one
// kind of message as an ordinary answer that stays open, with every value in it blanked. Every other message (changed
// files, errors with their source, the framework's own tools) stays here, and nothing from the reviewer is ever sent to
// the app's socket.

/** Next's two paths for its socket, below any base path. */
const SOCKET_PATH = /^(\/[A-Za-z0-9_-]+)*\/_next\/(hmr|webpack-hmr)$/;
/** The id Next gave the page. */
const PAGE_ID = /^[A-Za-z0-9_-]{1,128}$/;
/** The first byte of a message that carries debug data. Next's other messages are text, or another number. */
const DEBUG_DATA = 0;

/**
 * The parts of a message of debug data, by the whole shape Next 16 gives it: the byte above, the length of a page's id,
 * the id, then the data, which is empty once all of it has come. Null for any other message. The numbers are Next's to
 * change, and a message of any other shape stays here.
 */
function debugDataOf(message: Buffer): { id: string; start: Buffer; data: Buffer } | null {
  const [kind, length = 0] = message;
  const id = message.toString('latin1', 2, 2 + length);
  if (kind !== DEBUG_DATA || !PAGE_ID.test(id)) return null;
  return { id, start: message.subarray(0, 2 + length), data: message.subarray(2 + length) };
}
/** One message Next sends holds a batch of about 128 KB, or one longer row. */
const LONGEST_MESSAGE = 32 * 1024 * 1024;
/** The router waits four seconds for an answer to begin. */
const OPEN_MS = 3_000;
/** An empty message this often keeps what stands between the door and the browser from ending a quiet answer. */
const STILL_HERE_MS = 25_000;

/** The app's socket a request asks for the debug data of, as the target to open; null for any other request. */
export function debugDataTarget(
  method: string | undefined,
  path: string,
  target: string,
): string | null {
  if (method !== 'GET' || !SOCKET_PATH.test(path)) return null;
  const at = target.indexOf('?');
  const id = new URLSearchParams(at < 0 ? '' : target.slice(at + 1)).get('id');
  return id !== null && PAGE_ID.test(id) ? `${path}?id=${id}` : null;
}

/** A message with its length in front, four bytes, as `quiet-sockets.ts` reads it back. */
function framed(message: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(message.length);
  return Buffer.concat([length, message]);
}

export function sendDebugData(input: {
  /** What `debugDataTarget` made of the request. */
  target: string;
  request: IncomingMessage;
  response: ServerResponse;
  link: DoorLink;
  generation: DoorGeneration;
  limits: LinkLimits;
  answers: Set<OpenAnswer>;
  release: () => void;
  log: (message: string) => void;
}): void {
  const { response, link, generation, limits, answers } = input;
  input.request.resume();
  const address = generation.address.includes(':') ? `[${generation.address}]` : generation.address;
  const socket = new WebSocket(`ws://${address}:${String(generation.port)}${input.target}`, {
    headers: { Host: generation.host },
    handshakeTimeout: OPEN_MS,
    maxPayload: LONGEST_MESSAGE,
    followRedirects: false,
  });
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
      response.destroy();
      if (!closed) await closing;
    },
  };
  answers.add(answer);
  let still: NodeJS.Timeout | null = null;
  void closing.then(() => {
    if (still !== null) clearInterval(still);
    answers.delete(answer);
    input.release();
    socket.terminate();
  });

  const send = (message: Buffer): void => {
    const bytes = framed(message);
    if (!limits.spend(link, bytes.length)) {
      input.log('the link used its byte quota');
      void answer.end();
      return;
    }
    if (!response.write(bytes)) socket.pause();
  };
  response.on('drain', () => {
    socket.resume();
  });
  socket.on('open', () => {
    if (closed) return;
    response.writeHead(200, [
      ...adaptAnswerHeaders([], link),
      'Content-Type',
      'application/octet-stream',
      'Cache-Control',
      'no-store',
    ]);
    const nothing = Buffer.alloc(0);
    send(nothing);
    still = setInterval(() => {
      send(nothing);
    }, STILL_HERE_MS);
  });
  /** One for each page and step whose data is still coming: a row may be cut between two messages. */
  const blankers = new Map<string, (bytes: Buffer) => Buffer>();
  socket.on('message', (message, isBinary) => {
    // `binaryType` is left at its default, so a message is one Buffer.
    if (closed || !isBinary || !Buffer.isBuffer(message)) return;
    const debug = debugDataOf(message);
    if (debug === null) return;
    if (debug.data.length === 0) {
      blankers.delete(debug.id);
      send(message);
      return;
    }
    let blank = blankers.get(debug.id);
    if (blank === undefined) {
      blank = createRowBlanker(() => {
        input.log("React's debug data holds something the door does not know, which was held back");
      });
      blankers.set(debug.id, blank);
    }
    const passed = blank(debug.data);
    if (passed.length > 0) send(Buffer.concat([debug.start, passed]));
  });
  // An app with no such socket: the page needs nothing from it.
  socket.on('error', () => {
    if (closed || response.headersSent) return;
    response.writeHead(404, [...adaptAnswerHeaders([], link), 'Content-Length', '0']);
    response.end();
  });
  socket.on('close', () => {
    if (!closed && response.headersSent) response.end();
  });
}
