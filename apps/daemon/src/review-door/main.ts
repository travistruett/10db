/**
 * The review door: a process of its own that listens on a Unix socket in its folder for what
 * `cloudflared` brings from the Worker. It imports only `node:*`, zod and `@10db/contracts`, never
 * calls the daemon, and exits when its stdin closes, so a daemon that dies takes it along.
 *
 * Started as `node review-door.mjs <folder>`; reads the key and then reload lines on stdin and
 * writes table and mail lines on stdout. Until it checks signatures it answers 401 to every request.
 */
import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { Socket } from 'node:net';
import { isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { DoorInLine, lineOf, parseLine, SOCKET_FILE } from './lines';
import { DoorTable, TABLE_FILE } from './table';

/** Limits held before any signature is checked. */
const MAX_CONNECTIONS = 256;
const HEADERS_TIMEOUT_MS = 10_000;
const MAX_HEADER_BYTES = 64 * 1024;
/** How often Node checks the header limit; its default of 30 s would hold a silent socket that long. */
const CHECK_INTERVAL_MS = 1_000;
/** A kept-alive socket with no next request for this long is closed. */
const KEEP_ALIVE_MS = 5_000;

const dir = process.argv[2];
if (dir === undefined || !isAbsolute(dir)) {
  process.stderr.write('review door: started without its folder\n');
  process.exit(2);
}

// The socket is made 0600, and nothing else the door makes is readable by another user.
process.umask(0o077);

let key: Buffer | null = null;
let dropped = 0;
let listening: Promise<void> | null = null;

const server: Server = createServer(
  {
    maxHeaderSize: MAX_HEADER_BYTES,
    headersTimeout: HEADERS_TIMEOUT_MS,
    connectionsCheckingInterval: CHECK_INTERVAL_MS,
    keepAliveTimeout: KEEP_ALIVE_MS,
  },
  (request, response) => {
    clearTimeout(firstHeaders.get(request.socket));
    response.writeHead(401, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex',
    });
    response.end('Not signed by the router.\n');
  },
);
server.maxConnections = MAX_CONNECTIONS;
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

/** Reads the table file and reports its version when it is the one the daemon named. */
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
  // The door forwards nothing yet, so the table is checked and reported, not kept.
  process.stdout.write(lineOf({ kind: 'table', version }));
}

function shutdown(code: number): void {
  server.close();
  process.exit(code);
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
