import { realpathSync } from 'node:fs';
import { request } from 'node:http';
import { z } from 'zod';
import { isEqualOrUnder } from './protected-reads';

/**
 * The containers a session's commands started with the project's Docker switch on. They run in the
 * engine, outside every process tree, so the process watch never sees them. At a turn's or the
 * session's end, a running container started since then that is tied to the session's own ground (a
 * bind mount from, or a compose project in, its temp dir or its own copy) is stopped, never removed,
 * so `docker start` brings it back. It is judged by when it last started, not when it was created:
 * a stopped container is started again by the next `docker compose up` or `docker start`. Two kinds
 * are named in the log instead and left running: one tied only to a folder others share (Your
 * folder), where the builder runs their own `docker compose up`, and a compose stack in the
 * checkout, which the task's later steps reuse (the lane browser reaches the ports it publishes).
 * The engine is asked over its socket directly; no docker CLI runs, so nothing reads a config the
 * lane could write.
 */

/** One running container as the engine lists it. */
export interface ListedContainer {
  readonly id: string;
  readonly names: readonly string[];
  readonly image: string;
  /** Its bind mounts' host paths. */
  readonly binds: readonly string[];
  /** The folder of the compose project it belongs to, if any. */
  readonly composeDir: string | null;
  /** The engine socket it was listed on, and is stopped through. */
  readonly socket: string;
}

/** A listed container and when it last started, in ms. */
export interface EngineContainer extends ListedContainer {
  readonly startedAt: number;
}

const BIND_MOUNT = 'bind';
/** The label compose sets on each container to the folder its project file is in. */
const COMPOSE_WORKING_DIR = 'com.docker.compose.project.working_dir';
/** Docker Desktop's prefix for a host path inside its VM. */
const HOST_MNT = '/host_mnt';
/** How far the engine's clock may run behind the daemon's. */
const CLOCK_SLACK_MS = 2_000;

const ContainerListSchema = z.array(
  z.object({
    Id: z.string().min(1),
    Names: z.array(z.string()).nullish(),
    Image: z.string().nullish(),
    Mounts: z
      .array(z.object({ Type: z.string().nullish(), Source: z.string().nullish() }))
      .nullish(),
    Labels: z.record(z.string(), z.string()).nullish(),
  }),
);

const ContainerStateSchema = z.object({ State: z.object({ StartedAt: z.string().min(1) }) });

/** A host path as the engine reports it, without Docker Desktop's VM prefix. */
function hostPath(source: string): string {
  if (source.startsWith(`${HOST_MNT}/`)) return source.slice(HOST_MNT.length);
  return source;
}

/** The engine's `GET /containers/json` answer, read from `socket`. Throws when it is not a list. */
export function parseContainerList(body: unknown, socket: string): ListedContainer[] {
  return ContainerListSchema.parse(body).map((row) => ({
    id: row.Id,
    names: row.Names ?? [],
    image: row.Image ?? '',
    binds: (row.Mounts ?? [])
      .filter((mount) => mount.Type === BIND_MOUNT && typeof mount.Source === 'string')
      .map((mount) => hostPath(mount.Source ?? '')),
    composeDir: row.Labels?.[COMPOSE_WORKING_DIR] ?? null,
    socket,
  }));
}

/**
 * When a container last started, in ms, from the engine's `GET /containers/{id}/json` answer. The
 * listing's `Created` is when it was first made, which a restart never changes. Throws when the
 * answer holds no time.
 */
export function parseStartedAt(body: unknown): number {
  const startedAt = Date.parse(ContainerStateSchema.parse(body).State.StartedAt);
  if (Number.isNaN(startedAt)) throw new ContainerEngineError('the start time is no date');
  return startedAt;
}

/** What a session's containers are judged against. */
export interface ContainerScope {
  /** When the session (or its turn's jobs) began, in ms. */
  readonly since: number;
  /** The checkout, as written and by real path. */
  readonly checkout: readonly string[];
  /** The session's own temp dir, as written and by real path. */
  readonly tempDirs: readonly string[];
  /**
   * Whether the checkout is the session's own copy rather than a folder others share. A container
   * that only bind-mounts an own copy is stopped; a compose stack in the checkout is named either way.
   */
  readonly ownCopy: boolean;
}

export interface ContainerVerdict {
  readonly stop: readonly EngineContainer[];
  readonly name: readonly EngineContainer[];
}

const ContainerTie = { Stop: 'stop', Name: 'name' } as const;
type ContainerTie = (typeof ContainerTie)[keyof typeof ContainerTie];

/** What ties `container` to the session's ground, whenever it started; null when nothing does. */
function tieOf(container: ListedContainer, scope: ContainerScope): ContainerTie | null {
  const under = (paths: readonly string[], roots: readonly string[]): boolean =>
    paths.some((path) => roots.some((root) => isEqualOrUnder(path, root)));
  const compose = container.composeDir === null ? [] : [container.composeDir];
  // A stack started from the checkout is the one the task's later steps reuse, whatever it mounts.
  if (under(compose, scope.checkout)) return ContainerTie.Name;
  const ties = [...container.binds, ...compose];
  if (under(ties, scope.tempDirs)) return ContainerTie.Stop;
  if (under(ties, scope.checkout)) return scope.ownCopy ? ContainerTie.Stop : ContainerTie.Name;
  return null;
}

/** Which of `list` the session started, and of those, which to stop and which only to name. */
export function sessionContainers(
  list: readonly EngineContainer[],
  scope: ContainerScope,
): ContainerVerdict {
  const since = scope.since - CLOCK_SLACK_MS;
  const stop: EngineContainer[] = [];
  const name: EngineContainer[] = [];
  for (const container of list) {
    if (container.startedAt < since) continue;
    const tie = tieOf(container, scope);
    if (tie === ContainerTie.Stop) stop.push(container);
    else if (tie === ContainerTie.Name) name.push(container);
  }
  return { stop, name };
}

/** The engine, as the end of a session reaches it. */
export interface ContainerEngine {
  /** The running containers of every engine that answered, and the sockets that failed. */
  list(): Promise<{
    readonly containers: readonly ListedContainer[];
    readonly failed: readonly { readonly socket: string; readonly error: unknown }[];
  }>;
  /** When one container last started, in ms; null when it is gone. */
  startedAt(container: ListedContainer): Promise<number | null>;
  /** Stops one container, through the socket it was listed on. */
  stop(container: ListedContainer): Promise<void>;
}

/** What the engine could not do over its socket. */
export class ContainerEngineError extends Error {
  override readonly name = 'ContainerEngineError';
}

const LIST_PATH = '/containers/json';
const inspectPath = (id: string): string => `/containers/${encodeURIComponent(id)}/json`;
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
      const containers: ListedContainer[] = [];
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
    async startedAt(container) {
      const { status, body } = await call(
        container.socket,
        'GET',
        inspectPath(container.id),
        LIST_TIMEOUT_MS,
      );
      if (status === 404) return null;
      if (status !== 200) throw new ContainerEngineError(`inspect answered ${String(status)}`);
      // The engine's JSON is parsed by the schema in `parseStartedAt`.
      return parseStartedAt(JSON.parse(body) as unknown);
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
  /** Containers it could not inspect or stop, and sockets it could not list. */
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
  // Only a container tied to the session's ground is asked for its start time.
  const tied: EngineContainer[] = [];
  for (const container of listing.containers) {
    if (tieOf(container, scope) === null) continue;
    try {
      const startedAt = await engine.startedAt(container);
      if (startedAt !== null) tied.push({ ...container, startedAt });
    } catch (error) {
      failures.push({ what: container.names[0] ?? container.id, error });
    }
  }
  const verdict = sessionContainers(tied, scope);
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
