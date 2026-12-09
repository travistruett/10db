import { z } from 'zod';
import { ContainerEngineError, distinctSockets, engineCall, isNoEngine } from './engine-call';
import { COMPOSE_PROJECT, LIST_TIMEOUT_MS } from './lane-containers';
import { isEqualOrUnder } from './protected-reads';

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
  }[];
}

export interface CopyStacks {
  /** Containers labelled `project`; `engineDown` when no socket answered at all. */
  containersOf(
    project: string,
  ): Promise<{ readonly containers: readonly StackContainer[]; readonly engineDown: boolean }>;
  /** Containers publishing `hostPort`, of any project. */
  stackOnPort(hostPort: number): Promise<readonly StackContainer[]>;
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
    })),
  }));
}

const filterPath = (filters: Readonly<Record<string, readonly string[]>>): string =>
  `/containers/json?all=1&filters=${encodeURIComponent(JSON.stringify(filters))}`;

/** The stacks behind the sockets `sockets` names at each call. */
export function socketCopyStacks(sockets: () => readonly string[]): CopyStacks {
  const list = async (
    path: string,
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
    // A socket that fails matters only when no other socket listed anything.
    if (failure !== null && containers.length === 0) throw failure;
    return { containers, engineDown: tried === 0 || answered === 0 };
  };
  return {
    containersOf: (project) => list(filterPath({ label: [`${COMPOSE_PROJECT}=${project}`] })),
    async stackOnPort(hostPort) {
      return (await list(filterPath({ publish: [String(hostPort)] }))).containers;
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
