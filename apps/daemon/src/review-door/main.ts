/**
 * The review door: a process of its own that listens on a Unix socket in its folder for what
 * `cloudflared` brings from the Worker. It imports only `node:*`, zod and `@10db/contracts`, never
 * calls the daemon, and exits when its stdin closes, so a daemon that dies takes it along.
 *
 * Started as `node review-door.mjs <folder>`; reads the key and then reload lines on stdin and
 * writes table and mail lines on stdout. It answers only what the Worker signed (`requests.ts`).
 */
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import { isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import type { Duplex } from 'node:stream';
import { FIXED_HEADERS } from './adapter';
import type { OpenAnswer } from './forward';
import { KeptPages } from './kept-pages';
import { LinkLimits, type LabelUse } from './limits';
import { DoorInLine, lineOf, parseLine, SOCKET_FILE } from './lines';
import { answerRequest, refuseConnect, refuseUpgrade } from './requests';
import { DoorTable, PICKER_FILE, TABLE_FILE } from './table';

/** Limits held before any signature is checked. */
const MAX_CONNECTIONS = 1_024;
const HEADERS_TIMEOUT_MS = 10_000;
const MAX_HEADER_BYTES = 64 * 1024;
/** How often Node checks the header limit; its default of 30 s would hold a silent socket that long. */
const CHECK_INTERVAL_MS = 1_000;
/** A kept-alive socket with no next request for this long is closed. */
const KEEP_ALIVE_MS = 5_000;
/** The shortest time between two reports of the counts that changed. */
const USED_EVERY_MS = 10_000;

const dir = process.argv[2];
if (dir === undefined || !isAbsolute(dir)) {
  process.stderr.write('review door: started without its folder\n');
  process.exit(2);
}

const folder: string = dir;

// The socket is made 0600, and nothing else the door makes is readable by another user.
process.umask(0o077);

let key: Buffer | null = null;
let table: DoorTable | null = null;
let dropped = 0;
let listening: Promise<void> | null = null;
const answers = new Set<OpenAnswer>();
const keptPages = new KeptPages(answers);
let usedTimer: NodeJS.Timeout | null = null;
let usedAt = 0;

function writeUse(use: readonly LabelUse[]): void {
  for (const { label, quotaFrom, bytes } of use)
    process.stdout.write(lineOf({ kind: 'used', label, quotaFrom, bytes }));
}

/** A count changed: its `used` line goes out at most once every 10 s. */
function countChanged(): void {
  if (usedTimer !== null) return;
  usedTimer = setTimeout(
    () => {
      usedTimer = null;
      usedAt = Date.now();
      writeUse(limits.takeUse(false));
    },
    Math.max(0, usedAt + USED_EVERY_MS - Date.now()),
  );
}

const limits = new LinkLimits(countChanged);

/** The picker's file, read at the first request for it: a run serves the one it found. */
let pickerRead = false;
let pickerFile: Buffer | null = null;
function picker(): Buffer | null {
  if (!pickerRead) {
    pickerRead = true;
    try {
      pickerFile = readFileSync(join(folder, PICKER_FILE));
    } catch {
      pickerFile = null;
    }
  }
  return pickerFile;
}

function serve(request: IncomingMessage, response: ServerResponse): void {
  // The socket binds only on the key line, so a request never comes without a key.
  if (key === null) {
    response.destroy();
    return;
  }
  try {
    answerRequest(
      {
        key,
        table,
        limits,
        answers,
        keptPages,
        mail: () => process.stdout.write(lineOf({ kind: 'mail' })),
        picker,
      },
      request,
      response,
    );
  } catch {
    // One request's failure answers that request; it never takes the door down.
    process.stderr.write('review door: a request failed\n');
    if (response.headersSent) response.destroy();
    else {
      response.writeHead(502, [
        ...FIXED_HEADERS.flatMap(([name, value]) => [name, value]),
        'Content-Length',
        '0',
      ]);
      response.end();
    }
  }
}

const server: Server = createServer(
  {
    maxHeaderSize: MAX_HEADER_BYTES,
    headersTimeout: HEADERS_TIMEOUT_MS,
    connectionsCheckingInterval: CHECK_INTERVAL_MS,
    keepAliveTimeout: KEEP_ALIVE_MS,
  },
  (request, response) => {
    clearTimeout(firstHeaders.get(request.socket));
    serve(request, response);
  },
);
server.maxConnections = MAX_CONNECTIONS;
server.on('connect', (_request: IncomingMessage, socket: Duplex) => {
  refuseConnect(socket);
});
server.on('upgrade', (_request: IncomingMessage, socket: Duplex) => {
  refuseUpgrade(socket);
});
// Node's header limit starts with the first byte, so a socket that sends none would stay open: each
// gets the same limit from its connection until its first request.
const firstHeaders = new WeakMap<Socket, NodeJS.Timeout>();
server.on('connection', (socket: Socket) => {
  const timer = setTimeout(() => socket.destroy(), HEADERS_TIMEOUT_MS);
  firstHeaders.set(socket, timer);
  socket.once('close', () => {
    clearTimeout(timer);
  });
});

function listen(folder: string): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(join(folder, SOCKET_FILE), () => {
      server.off('error', reject);
      resolve();
    });
  });
}

function drop(): void {
  dropped += 1;
  process.stderr.write(`review door: dropped an unreadable line (${String(dropped)} so far)\n`);
}

/** Ends the open answers of every link and generation `next` no longer has. */
async function endGone(next: DoorTable): Promise<void> {
  const gone = [...answers].filter(({ link, generation }) => {
    const kept = next.links.find((l) => l.label === link.label && l.epoch === link.epoch);
    return kept?.generations.some((g) => g.number === generation.number) !== true;
  });
  await Promise.all(gone.map((answer) => answer.end()));
}

/**
 * Reads the table file and, when it is the version the daemon named, serves it: what left the table
 * has its open answers ended before the version is reported.
 */
async function reload(folder: string, version: number): Promise<void> {
  let text: string;
  try {
    text = await readFile(join(folder, TABLE_FILE), 'utf8');
  } catch {
    process.stderr.write('review door: the table could not be read\n');
    return;
  }
  const read = parseLine(DoorTable, text);
  if (read?.version !== version) {
    process.stderr.write(`review door: the table is not version ${String(version)}\n`);
    return;
  }
  table = read;
  const ended = limits.setTable(read);
  await endGone(read);
  // Every count goes out before the table, so the daemon holds them all once it is reported.
  writeUse([...ended, ...limits.takeUse(true)]);
  process.stdout.write(lineOf({ kind: 'table', version }));
}

/** How long a last `used` line may take to leave before the door exits anyway. */
const LAST_LINE_MS = 1_000;
let shuttingDown = false;

/** Sends every label's count, so a stop loses no counted byte, then exits. */
function shutdown(code: number): void {
  if (shuttingDown) return;
  shuttingDown = true;
  server.close();
  const lines = limits
    .takeUse(true)
    .map(({ label, quotaFrom, bytes }) => lineOf({ kind: 'used', label, quotaFrom, bytes }));
  // A pipe's writes are asynchronous on macOS: exit once the lines are out, or the daemon is gone.
  setTimeout(() => process.exit(code), LAST_LINE_MS);
  process.stdout.write(lines.join(''), () => process.exit(code));
}

const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
let queue: Promise<void> = Promise.resolve();
input.on('line', (text) => {
  const line = parseLine(DoorInLine, text);
  if (line === null) {
    drop();
    return;
  }
  switch (line.kind) {
    case 'key': {
      if (key !== null) {
        drop();
        return;
      }
      key = Buffer.from(line.key, 'base64');
      listening = listen(dir).catch((error: unknown) => {
        const code = error instanceof Error && 'code' in error ? String(error.code) : 'unknown';
        process.stderr.write(`review door: could not listen on its socket (${code})\n`);
        shutdown(1);
      });
      return;
    }
    case 'reload': {
      // A reload before the key has no socket to serve the table on.
      if (listening === null) {
        drop();
        return;
      }
      const ready = listening;
      queue = queue.then(() => ready).then(() => reload(dir, line.version));
      return;
    }
  }
});
input.on('close', () => {
  shutdown(0);
});
process.on('SIGTERM', () => {
  shutdown(0);
});
process.on('SIGINT', () => {
  shutdown(0);
});
