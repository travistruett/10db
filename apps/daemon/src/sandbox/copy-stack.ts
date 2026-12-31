import { existsSync } from 'node:fs';
import { z } from 'zod';
import { removeComposeStack, type ComposeEngine } from './compose-stacks';
import { ContainerEngineError, distinctSockets, engineCall, isNoEngine } from './engine-call';
import { COMPOSE_PROJECT, LIST_TIMEOUT_MS } from './lane-containers';
import { isEqualOrUnder } from './protected-reads';
import { realOrSelf } from './real-or-self';

/**
 * A copy's compose stack as the engine reports it, read over each socket with no docker CLI: its
 * containers by the labels compose sets, and whether its web service publishes the port 10db picked on
 * loopback. `webBinding` is the pure rule; `socketCopyStacks` is the engine.
 */

const COMPOSE_SERVICE = 'com.docker.compose.service';
const COMPOSE_WORKING_DIR = 'com.docker.compose.project.working_dir';
const LOOPBACK = '127.0.0.1';

export interface StackContainer {
  readonly id: string;
  readonly socket: string;
  readonly project: string;
  readonly service: string | null;
  readonly workingDir: string | null;
  readonly running: boolean;
  readonly ports: readonly {
    readonly ip: string;
    readonly privatePort: number;
    readonly publicPort: number | null;
    readonly protocol: string;
    /** False only when the engine omitted the protocol and compatibility supplied `tcp`. */
    readonly protocolDeclared?: boolean;
  }[];
}

export interface StackReadOptions {
  /** Proof reads fail unless every configured engine answers; cleanup keeps the best answer it can get. */
  readonly requireAll?: boolean;
}

export interface CopyStacks {
  /** Containers labelled `project`; `engineDown` when no socket answered at all. */
  containersOf(
    project: string,
    options?: StackReadOptions,
  ): Promise<{ readonly containers: readonly StackContainer[]; readonly engineDown: boolean }>;
  /** Containers publishing `hostPort`, of any project. */
  stackOnPort(hostPort: number, options?: StackReadOptions): Promise<readonly StackContainer[]>;
}

const StackListSchema = z.array(
  z.object({
    Id: z.string().min(1),
    State: z.string().nullish(),
    Ports: z
      .array(
        z.object({
          IP: z.string().nullish(),
          PrivatePort: z.number(),
          PublicPort: z.number().nullish(),
          Type: z.string().nullish(),
        }),
      )
      .nullish(),
    Labels: z.record(z.string(), z.string()).nullish(),
  }),
);

/** The engine's `GET /containers/json` answer, read from `socket`. Throws when it is not a list. */
function parseStackList(body: unknown, socket: string): StackContainer[] {
  return StackListSchema.parse(body).map((row) => ({
    id: row.Id,
    socket,
    project: row.Labels?.[COMPOSE_PROJECT] ?? '',
    service: row.Labels?.[COMPOSE_SERVICE] ?? null,
    workingDir: row.Labels?.[COMPOSE_WORKING_DIR] ?? null,
    running: row.State === 'running',
    ports: (row.Ports ?? []).map((port) => ({
      ip: port.IP ?? '',
      privatePort: port.PrivatePort,
      publicPort: port.PublicPort ?? null,
      protocol: port.Type ?? 'tcp',
      protocolDeclared: port.Type !== null && port.Type !== undefined,
    })),
  }));
}

const filterPath = (filters: Readonly<Record<string, readonly string[]>>): string =>
  `/containers/json?all=1&filters=${encodeURIComponent(JSON.stringify(filters))}`;

/** The stacks behind the sockets `sockets` names at each call. */
export function socketCopyStacks(sockets: () => readonly string[]): CopyStacks {
  const list = async (
    path: string,
    options: StackReadOptions = {},
  ): Promise<{ containers: StackContainer[]; engineDown: boolean }> => {
    const containers: StackContainer[] = [];
    let answered = 0;
    let tried = 0;
    let failure: Error | null = null;
    for (const socket of distinctSockets(sockets())) {
      tried += 1;
      try {
        const { status, bytes } = await engineCall(socket, 'GET', path, LIST_TIMEOUT_MS);
        if (status !== 200) throw new ContainerEngineError(`listing answered ${String(status)}`);
        // The engine's JSON is parsed by the schema in `parseStackList`.
        containers.push(...parseStackList(JSON.parse(bytes.toString('utf8')) as unknown, socket));
        answered += 1;
      } catch (error) {
        if (!isNoEngine(error))
          failure ??= error instanceof Error ? error : new ContainerEngineError('listing failed');
      }
    }
    // Cleanup reads keep a partial answer. Proof reads cannot rule out a publisher on an unanswered engine.
    if (failure !== null && (options.requireAll === true || containers.length === 0)) throw failure;
    return { containers, engineDown: tried === 0 || answered === 0 };
  };
  return {
    containersOf: (project, options) =>
      list(filterPath({ label: [`${COMPOSE_PROJECT}=${project}`] }), options),
    async stackOnPort(hostPort, options) {
      return (await list(filterPath({ publish: [String(hostPort)] }), options)).containers;
    },
  };
}

/**
 * Whether the copy's web service runs from the copy and publishes `want.port` on `127.0.0.1:<hostPort>`.
 * The problems, in the order they are looked for, name what the compose file must do.
 */
export function webBinding(
  list: readonly StackContainer[],
  want: {
    readonly project: string;
    readonly folders: readonly string[];
    readonly service: string;
    readonly port: number;
    readonly hostPort: number;
  },
): { readonly ok: true } | { readonly ok: false; readonly problem: string } {
  const { service, port, hostPort } = want;
  const running = list.filter(
    (c) => c.project === want.project && c.service === service && c.running,
  );
  if (running.length === 0)
    return { ok: false, problem: `The copy's stack has no running ${service}` };
  const own = running.filter(
    (c) =>
      c.workingDir !== null &&
      want.folders.some((folder) => isEqualOrUnder(c.workingDir ?? '', folder)),
  );
  if (own.length === 0)
    return { ok: false, problem: `${service} runs from another folder, not the copy` };
  const published = own.flatMap((c) => c.ports.filter((p) => p.publicPort !== null));
  const web = published.filter((p) => p.privatePort === port && p.protocol === 'tcp');
  if (web.length === 0)
    return {
      ok: false,
      problem: `${service} doesn't publish port ${String(port)}; the compose file publishes it on ${LOOPBACK}:\${PORT}`,
    };
  const expected = `${LOOPBACK}:${String(hostPort)}`;
  // Every publish of the service must stay on loopback, and the web port must be the one 10db picked.
  const stray =
    published.find((p) => p.ip !== LOOPBACK) ?? web.find((p) => p.publicPort !== hostPort);
  if (stray === undefined) return { ok: true };
  return {
    ok: false,
    problem: `${service} publishes ${String(stray.privatePort)} on ${stray.ip}:${String(stray.publicPort ?? '')}, not ${expected}`,
  };
}

export type StackRemoved =
  | { readonly kind: 'removed'; readonly ids: readonly string[] }
  | { readonly kind: 'none' | 'engine_down' }
  | {
      readonly kind: 'failed';
      readonly failures: readonly string[];
      /** Containers a part-way removal did take away, so a later wake does not start them. */
      readonly ids: readonly string[];
      /** Set when the stack could not even be listed, so there may be none. */
      readonly unread?: true;
    };

/**
 * Removes the copy's compose stack by its labels: containers, networks and volumes of `project` whose
 * compose folder is the copy's (or its real path). With no `folder` (a copy whose worktree is gone), the
 * project's containers are taken when they all share one folder. Never rejects.
 */
export async function removeCopyStack(
  deps: { readonly stacks: CopyStacks; readonly compose: ComposeEngine },
  copy: { readonly project: string; readonly folder: string | null },
): Promise<StackRemoved> {
  let listing: Awaited<ReturnType<CopyStacks['containersOf']>>;
  try {
    listing = await deps.stacks.containersOf(copy.project);
  } catch (error) {
    return {
      kind: 'failed',
      failures: [
        `listing ${copy.project}: ${error instanceof Error ? error.message : String(error)}`,
      ],
      ids: [],
      unread: true,
    };
  }
  if (listing.engineDown) return { kind: 'engine_down' };
  let mine: readonly StackContainer[];
  if (copy.folder === null) {
    const dirs = new Set(listing.containers.map((c) => c.workingDir));
    if (dirs.size > 1)
      return {
        kind: 'failed',
        failures: [`${copy.project} runs from more than one folder`],
        ids: [],
      };
    if (dirs.has(null))
      return {
        kind: 'failed',
        failures: [`${copy.project} has containers that name no folder`],
        ids: [],
      };
    mine = listing.containers;
  } else {
    const roots = [copy.folder, realOrSelf(copy.folder)];
    mine = listing.containers.filter(
      (c) =>
        c.workingDir !== null && roots.some((root) => isEqualOrUnder(c.workingDir ?? '', root)),
    );
    // A folder that is gone can't be resolved to the real path its stack was labelled with. The project
    // name is the copy's own, so a stack from one gone folder is the copy's.
    if (mine.length === 0 && !existsSync(copy.folder)) {
      const gone = listing.containers.filter(
        (c) => c.workingDir !== null && !existsSync(c.workingDir),
      );
      if (new Set(gone.map((c) => c.workingDir)).size === 1) mine = gone;
    }
  }
  if (mine.length === 0) return { kind: 'none' };
  const groups = new Map<string, { socket: string; workingDir: string }>();
  for (const c of mine)
    if (c.workingDir !== null)
      groups.set(`${c.socket}\n${c.workingDir}`, { socket: c.socket, workingDir: c.workingDir });
  const failures: string[] = [];
  for (const { socket, workingDir } of groups.values()) {
    const done = await removeComposeStack(deps.compose, {
      project: copy.project,
      workingDir,
      socket,
    });
    failures.push(...done.failures);
  }
  if (failures.length === 0) return { kind: 'removed', ids: mine.map((c) => c.id) };
  let ids: string[] = [];
  try {
    const listed = await deps.stacks.containersOf(copy.project);
    // An engine that didn't answer lists nothing, which says nothing about what is gone.
    if (!listed.engineDown) {
      const left = new Set(listed.containers.map((c) => c.id));
      ids = mine.filter((c) => !left.has(c.id)).map((c) => c.id);
    }
  } catch {
    // What was taken away is unknown; the retry's wake reports what it can't start.
  }
  return { kind: 'failed', failures, ids };
}

/** The compose folder of a container in `list` that is not under any of `folders`; null when all are. */
export function strayWorkingDir(
  list: readonly StackContainer[],
  folders: readonly string[],
): string | null {
  for (const c of list) {
    if (!c.running || c.workingDir === null) continue;
    const dir = c.workingDir;
    if (!folders.some((folder) => isEqualOrUnder(dir, folder))) return dir;
  }
  return null;
}
