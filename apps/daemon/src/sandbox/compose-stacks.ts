import { z } from 'zod';
import { ContainerEngineError, engineCall, isNoEngine } from './engine-call';
import {
  COMPOSE_PROJECT,
  LIST_TIMEOUT_MS,
  parseContainerList,
  type ContainerScope,
  type EngineContainer,
  type ListedContainer,
} from './lane-containers';
import { isEqualOrUnder } from './protected-reads';

/**
 * The compose projects a lane session started, and their removal once the task is over. The session's
 * end already decides which containers are its own (`endSessionContainers`: started since the session
 * began and tied to its temp dir or its own copy); a compose project among them is recorded as a stack
 * (its name, the folder its file is in, the engine socket). When the task lands or is retired, each
 * recorded stack's containers, networks and volumes are removed through the engine's socket, found by
 * the compose labels and never by a name pattern. A project whose folder is Your folder, or any folder
 * the session did not start from, is never recorded, and a project with a container from another
 * folder is left whole: a stack the builder or another task started under the same name is not this
 * one's.
 */

/** One compose project a lane session started. */
export const ComposeStackSchema = z.object({
  project: z.string().min(1),
  /** The folder of its compose file, as the engine reports it. */
  workingDir: z.string().min(1),
  /** The engine socket it was found on and is removed through. */
  socket: z.string().min(1),
});
export type ComposeStack = z.infer<typeof ComposeStackSchema>;

const sameStack = (a: ComposeStack, b: ComposeStack): boolean =>
  a.project === b.project && a.workingDir === b.workingDir && a.socket === b.socket;

/** `known` with `added` joined, each stack once. */
export function withStacks(
  known: readonly ComposeStack[],
  added: readonly ComposeStack[],
): ComposeStack[] {
  const all = [...known];
  for (const stack of added) if (!all.some((have) => sameStack(have, stack))) all.push(stack);
  return all;
}

/**
 * The compose projects of the containers a session started. Only a project whose folder is the
 * session's temp dir, or its own copy's checkout, counts: a compose file in a folder others share
 * (Your folder) may be the builder's own stack.
 */
export function ownedStacks(
  started: readonly EngineContainer[],
  scope: ContainerScope,
): ComposeStack[] {
  const roots = scope.ownCopy ? [...scope.tempDirs, ...scope.checkout] : [...scope.tempDirs];
  const stacks: ComposeStack[] = [];
  for (const container of started) {
    const { composeProject: project, composeDir: workingDir } = container;
    if (project === null || workingDir === null) continue;
    if (!roots.some((root) => isEqualOrUnder(workingDir, root))) continue;
    stacks.push({ project, workingDir, socket: container.socket });
  }
  return withStacks([], stacks);
}

/** The engine, as the removal of a stack reaches it. */
export interface ComposeEngine {
  /** Every container, running or not, labelled as part of `project`. */
  containersOf(socket: string, project: string): Promise<readonly ListedContainer[]>;
  /** Removes one container with its anonymous volumes, killing it first when it runs. */
  removeContainer(container: ListedContainer): Promise<void>;
  /** The ids of the networks labelled as part of `project`. */
  networksOf(socket: string, project: string): Promise<readonly string[]>;
  removeNetwork(socket: string, id: string): Promise<void>;
  /** The names of the volumes labelled as part of `project`. */
  volumesOf(socket: string, project: string): Promise<readonly string[]>;
  removeVolume(socket: string, name: string): Promise<void>;
}

const REMOVE_TIMEOUT_MS = 30_000;
const NetworkListSchema = z.array(z.object({ Id: z.string().min(1) }));
const VolumeListSchema = z.object({
  Volumes: z.array(z.object({ Name: z.string().min(1) })).nullish(),
});

/** The engine's own filter text for everything labelled with the project. */
const projectFilter = (project: string): string =>
  encodeURIComponent(JSON.stringify({ label: [`${COMPOSE_PROJECT}=${project}`] }));

/** The engine behind each socket a stack names. */
export function socketComposeEngine(): ComposeEngine {
  const read = async (socket: string, path: string): Promise<unknown> => {
    const { status, bytes } = await engineCall(socket, 'GET', path, LIST_TIMEOUT_MS);
    if (status !== 200) throw new ContainerEngineError(`${path} answered ${String(status)}`);
    // The engine's JSON is parsed by the callers' schemas.
    return JSON.parse(bytes.toString('utf8')) as unknown;
  };
  const remove = async (socket: string, path: string): Promise<void> => {
    const { status } = await engineCall(socket, 'DELETE', path, REMOVE_TIMEOUT_MS);
    // 404: already gone.
    if (status !== 204 && status !== 200 && status !== 404)
      throw new ContainerEngineError(`removing ${path} answered ${String(status)}`);
  };
  return {
    async containersOf(socket, project) {
      return parseContainerList(
        await read(socket, `/containers/json?all=1&filters=${projectFilter(project)}`),
        socket,
      );
    },
    removeContainer: (container) =>
      remove(container.socket, `/containers/${encodeURIComponent(container.id)}?force=1&v=1`),
    async networksOf(socket, project) {
      const list = NetworkListSchema.parse(
        await read(socket, `/networks?filters=${projectFilter(project)}`),
      );
      return list.map((network) => network.Id);
    },
    removeNetwork: (socket, id) => remove(socket, `/networks/${encodeURIComponent(id)}`),
    async volumesOf(socket, project) {
      const list = VolumeListSchema.parse(
        await read(socket, `/volumes?filters=${projectFilter(project)}`),
      );
      return (list.Volumes ?? []).map((volume) => volume.Name);
    },
    removeVolume: (socket, name) => remove(socket, `/volumes/${encodeURIComponent(name)}`),
  };
}

/** What the removal of one stack did. */
export interface StackRemoval {
  readonly stack: ComposeStack;
  readonly containers: number;
  readonly networks: number;
  readonly volumes: number;
  /**
   * Set when a container of the project from another folder exists: the project's networks and volumes
   * could be that stack's, so they were left, and only this folder's containers went.
   */
  readonly sharedName: boolean;
  /** What could not be removed or listed; a stack with any is tried again. */
  readonly failures: readonly string[];
}

const reason = (error: unknown): string =>
  isNoEngine(error)
    ? 'no container engine answers on its socket'
    : error instanceof Error
      ? error.message
      : String(error);

/**
 * Removes `stack`'s containers, networks and volumes. Never rejects: what fails is in `failures`.
 * Safe to repeat; what is already gone is not an error.
 */
export async function removeComposeStack(
  engine: ComposeEngine,
  stack: ComposeStack,
): Promise<StackRemoval> {
  const failures: string[] = [];
  let containers = 0;
  let networks = 0;
  let volumes = 0;
  let listed: readonly ListedContainer[];
  try {
    listed = await engine.containersOf(stack.socket, stack.project);
  } catch (error) {
    return {
      stack,
      containers,
      networks,
      volumes,
      sharedName: false,
      failures: [`listing ${stack.project}: ${reason(error)}`],
    };
  }
  const ours = listed.filter((container) => container.composeDir === stack.workingDir);
  const sharedName = ours.length < listed.length;
  for (const container of ours) {
    try {
      await engine.removeContainer(container);
      containers += 1;
    } catch (error) {
      failures.push(`container ${container.names[0] ?? container.id}: ${reason(error)}`);
    }
  }
  if (!sharedName && failures.length === 0) {
    try {
      for (const id of await engine.networksOf(stack.socket, stack.project)) {
        try {
          await engine.removeNetwork(stack.socket, id);
          networks += 1;
        } catch (error) {
          failures.push(`network ${id.slice(0, 12)}: ${reason(error)}`);
        }
      }
      for (const name of await engine.volumesOf(stack.socket, stack.project)) {
        try {
          await engine.removeVolume(stack.socket, name);
          volumes += 1;
        } catch (error) {
          failures.push(`volume ${name}: ${reason(error)}`);
        }
      }
    } catch (error) {
      failures.push(`listing networks and volumes of ${stack.project}: ${reason(error)}`);
    }
  }
  return { stack, containers, networks, volumes, sharedName, failures };
}
