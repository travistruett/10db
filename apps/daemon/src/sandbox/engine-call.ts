import { realpathSync } from 'node:fs';
import { request } from 'node:http';

/**
 * One call to a Docker engine over its unix socket, with `node:http`: no docker CLI runs, so nothing
 * reads a config a lane or a gate could write.
 */

/** What the engine could not do over its socket. */
export class ContainerEngineError extends Error {
  override readonly name = 'ContainerEngineError';
}

const MAX_BODY_BYTES = 8 * 1024 * 1024;
/** Codes for a socket with no engine behind it, which is no failure: nothing can have started there. */
const NO_ENGINE: ReadonlySet<string> = new Set(['ENOENT', 'ECONNREFUSED']);

const errorCode = (error: unknown): string | undefined =>
  error instanceof Error && 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined;

/** True when `error` says no engine listens on the socket. */
export function isNoEngine(error: unknown): boolean {
  const code = errorCode(error);
  return code !== undefined && NO_ENGINE.has(code);
}

/** One HTTP call over a unix socket, with an optional JSON body: its status and the bytes it answered. */
export function engineCall(
  socket: string,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  timeoutMs: number,
  json?: unknown,
): Promise<{ status: number; bytes: Buffer }> {
  return new Promise((resolve, reject) => {
    const payload = json === undefined ? null : Buffer.from(JSON.stringify(json), 'utf8');
    const req = request(
      {
        socketPath: socket,
        method,
        path,
        headers: {
          host: 'docker',
          ...(payload === null
            ? {}
            : { 'content-type': 'application/json', 'content-length': payload.length }),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_BODY_BYTES) req.destroy(new ContainerEngineError('answer too large'));
          else chunks.push(chunk);
        });
        res.on('end', () => {
          clearTimeout(timer);
          resolve({ status: res.statusCode ?? 0, bytes: Buffer.concat(chunks) });
        });
        res.on('error', reject);
      },
    );
    const timer = setTimeout(() => {
      req.destroy(new ContainerEngineError(`no answer in ${String(timeoutMs)} ms`));
    }, timeoutMs);
    timer.unref();
    req.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    req.end(payload ?? undefined);
  });
}

/** Each socket once, by real path; a path that resolves to nothing is kept as written. */
export function distinctSockets(sockets: readonly string[]): string[] {
  const byReal = new Map<string, string>();
  for (const socket of sockets) {
    let real = socket;
    try {
      real = realpathSync(socket);
    } catch {
      // No socket there now: the call says so.
    }
    if (!byReal.has(real)) byReal.set(real, socket);
  }
  return [...byReal.values()];
}
