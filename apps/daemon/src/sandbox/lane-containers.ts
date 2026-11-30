import { realpathSync } from 'node:fs';
import { request } from 'node:http';
import { z } from 'zod';
import { isEqualOrUnder } from './protected-reads';

/**
 * The containers a session's commands started with the project's Docker switch on. They run in the
 * engine, outside every process tree, so the process watch never sees them. At a turn's or the
 * session's end, a running container created since then that is tied to the session's own ground (a
 * bind mount from, or a compose project in, its temp dir or its own copy) is stopped, never removed,
 * so `docker start` brings it back. One tied only to a folder others share (Your folder) is named in
 * the log instead: the builder runs their own `docker compose up` there. The engine is asked over its
 * socket directly; no docker CLI runs, so nothing reads a config the lane could write.
 */

/** One running container, as far as the rule reads it. */
export interface EngineContainer {
  readonly id: string;
  readonly names: readonly string[];
  readonly image: string;
  /** When the engine created it, in unix seconds. */
  readonly createdAt: number;
  /** Its bind mounts' host paths. */
  readonly binds: readonly string[];
  /** The folder of the compose project it belongs to, if any. */
  readonly composeDir: string | null;
  /** The engine socket it was listed on, and is stopped through. */
  readonly socket: string;
}

const BIND_MOUNT = 'bind';
/** The label compose sets on each container to the folder its project file is in. */
const COMPOSE_WORKING_DIR = 'com.docker.compose.project.working_dir';
/** Docker Desktop's prefix for a host path inside its VM. */
const HOST_MNT = '/host_mnt';
/** How far the engine's clock may run behind the daemon's. */
const CLOCK_SLACK_S = 2;

const ContainerListSchema = z.array(
  z.object({
    Id: z.string().min(1),
    Names: z.array(z.string()).nullish(),
    Image: z.string().nullish(),
    Created: z.number(),
    Mounts: z
      .array(z.object({ Type: z.string().nullish(), Source: z.string().nullish() }))
      .nullish(),
    Labels: z.record(z.string(), z.string()).nullish(),
  }),
);

/** A host path as the engine reports it, without Docker Desktop's VM prefix. */
function hostPath(source: string): string {
  if (source.startsWith(`${HOST_MNT}/`)) return source.slice(HOST_MNT.length);
  return source;
}

/** The engine's `GET /containers/json` answer, read from `socket`. Throws when it is not a list. */
export function parseContainerList(body: unknown, socket: string): EngineContainer[] {
  return ContainerListSchema.parse(body).map((row) => ({
    id: row.Id,
    names: row.Names ?? [],
    image: row.Image ?? '',
    createdAt: row.Created,
    binds: (row.Mounts ?? [])
      .filter((mount) => mount.Type === BIND_MOUNT && typeof mount.Source === 'string')
      .map((mount) => hostPath(mount.Source ?? '')),
    composeDir: row.Labels?.[COMPOSE_WORKING_DIR] ?? null,
    socket,
  }));
}

/** What a session's containers are judged against. */
export interface ContainerScope {
  /** When the session (or its turn's jobs) began, in ms. */
  readonly since: number;
  /** The checkout, as written and by real path. */
  readonly checkout: readonly string[];
  /** The session's own temp dir, as written and by real path. */
  readonly tempDirs: readonly string[];
  /** Whether the checkout is the session's own copy rather than a folder others share. */
  readonly ownCopy: boolean;
}

export interface ContainerVerdict {
  readonly stop: readonly EngineContainer[];
  readonly name: readonly EngineContainer[];
}

/** Which of `list` the session started, and of those, which to stop and which only to name. */
export function sessionContainers(
  list: readonly EngineContainer[],
  scope: ContainerScope,
): ContainerVerdict {
  const since = scope.since / 1000 - CLOCK_SLACK_S;
  const stop: EngineContainer[] = [];
  const name: EngineContainer[] = [];
  for (const container of list) {
    if (container.createdAt < since) continue;
    const ties = [
      ...container.binds,
      ...(container.composeDir === null ? [] : [container.composeDir]),
    ];
    const tied = (roots: readonly string[]): boolean =>
      ties.some((path) => roots.some((root) => isEqualOrUnder(path, root)));
    if (tied(scope.tempDirs)) stop.push(container);
    else if (tied(scope.checkout)) (scope.ownCopy ? stop : name).push(container);
  }
  return { stop, name };
}

/** The engine, as the end of a session reaches it. */
export interface ContainerEngine {
  /** The running containers of every engine that answered, and the sockets that failed. */
  list(): Promise<{
    readonly containers: readonly EngineContainer[];
    readonly failed: readonly { readonly socket: string; readonly error: unknown }[];
  }>;
  /** Stops one container, through the socket it was listed on. */
  stop(container: EngineContainer): Promise<void>;
}

/** What the engine could not do over its socket. */
export class ContainerEngineError extends Error {
  override readonly name = 'ContainerEngineError';
}

const LIST_PATH = '/containers/json';
const stopPath = (id: string): string => `/containers/${encodeURIComponent(id)}/stop?t=5`;
const LIST_TIMEOUT_MS = 3_000;
/** The engine waits up to the `t=5` it is given before it kills a container. */
const STOP_TIMEOUT_MS = 15_000;
const MAX_BODY_BYTES = 8 * 1024 * 1024;
/** Codes for a socket with no engine behind it, which is no failure: nothing can have started there. */
const NO_ENGINE: ReadonlySet<string> = new Set(['ENOENT', 'ECONNREFUSED']);

const errorCode = (error: unknown): string | undefined =>
  error instanceof Error && 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined;

/** One HTTP call over a unix socket: its status and body. */
function call(
  socket: string,
  method: 'GET' | 'POST',
  path: string,
  timeoutMs: number,
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request(
      { socketPath: socket, method, path, headers: { host: 'docker' } },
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
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') });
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
    req.end();
  });
}

/** Each socket once, by real path; a path that resolves to nothing is kept as written. */
function distinctSockets(sockets: readonly string[]): string[] {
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

/** The engine behind `sockets`, the profile's own (`dockerAccess`). */
export function socketEngine(sockets: readonly string[]): ContainerEngine {
  return {
    async list() {
      const containers: EngineContainer[] = [];
      const failed: { socket: string; error: unknown }[] = [];
      for (const socket of distinctSockets(sockets)) {
        try {
          const { status, body } = await call(socket, 'GET', LIST_PATH, LIST_TIMEOUT_MS);
          if (status !== 200) throw new ContainerEngineError(`listing answered ${String(status)}`);
          // The engine's JSON is parsed by the schema in `parseContainerList`.
          containers.push(...parseContainerList(JSON.parse(body) as unknown, socket));
        } catch (error) {
          const code = errorCode(error);
          if (code === undefined || !NO_ENGINE.has(code)) failed.push({ socket, error });
        }
      }
      return { containers, failed };
    },
    async stop(container) {
      const { status } = await call(
        container.socket,
        'POST',
        stopPath(container.id),
        STOP_TIMEOUT_MS,
      );
      // 304: already stopped; 404: gone.
      if (status !== 204 && status !== 304 && status !== 404) {
        throw new ContainerEngineError(`stop answered ${String(status)}`);
      }
    },
  };
}

/** What the end of a session did with its containers. */
export interface ContainerEnding {
  readonly stopped: readonly EngineContainer[];
  readonly named: readonly EngineContainer[];
  /** Containers it could not stop, and sockets it could not list. */
  readonly failures: readonly { readonly what: string; readonly error: unknown }[];
}

/** Stops and names the session's containers on `engine`. Never rejects. */
export async function endSessionContainers(
  engine: ContainerEngine,
  scope: ContainerScope,
): Promise<ContainerEnding> {
  let listing: Awaited<ReturnType<ContainerEngine['list']>>;
  try {
    listing = await engine.list();
  } catch (error) {
    return { stopped: [], named: [], failures: [{ what: 'the engine', error }] };
  }
  const failures = listing.failed.map((f) => ({ what: f.socket, error: f.error }));
  const verdict = sessionContainers(listing.containers, scope);
  const stopped: EngineContainer[] = [];
  for (const container of verdict.stop) {
    try {
      await engine.stop(container);
      stopped.push(container);
    } catch (error) {
      failures.push({ what: container.names[0] ?? container.id, error });
    }
  }
  return { stopped, named: verdict.name, failures };
}
