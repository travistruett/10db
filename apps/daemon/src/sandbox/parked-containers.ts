import {
  deleteAppSetting,
  getAppSetting,
  setAppSetting,
  type DbReader,
  type WriteContext,
} from '@10db/db';
import { z } from 'zod';
import type { ComposeStack } from './compose-stacks';
import { ContainerEngineError, engineCall } from './engine-call';
import {
  inspectPath,
  LIST_TIMEOUT_MS,
  socketEngine,
  type ContainerEngine,
  type ListedContainer,
} from './lane-containers';
import { isEqualOrUnder } from './protected-reads';

/**
 * A failed copy's containers, stopped until its work goes on. A gate's `compose up` outlives the
 * gate, and a FAILED copy is kept for Retry, so its stack would run until Abandon. The containers are
 * stopped, never removed, so their volumes and data stay; which were stopped is recorded per batch, and
 * exactly those are started again. The engine is asked over its socket, as for a session's containers.
 */

/**
 * Which of `list` belong to the copy at `roots` (its path as written and by real path): a compose
 * stack in it, a bind mount from it, or a stack one of its lanes recorded (`stacks`, which may sit in a
 * lane's temp dir).
 */
export function copyContainers(
  list: readonly ListedContainer[],
  roots: readonly string[],
  stacks: readonly ComposeStack[],
): ListedContainer[] {
  const inCopy = (path: string): boolean => roots.some((root) => isEqualOrUnder(path, root));
  return list.filter(
    (container) =>
      (container.composeDir !== null && inCopy(container.composeDir)) ||
      container.binds.some(inCopy) ||
      stacks.some(
        (stack) =>
          stack.socket === container.socket &&
          stack.project === container.composeProject &&
          stack.workingDir === container.composeDir,
      ),
  );
}

const ParkedContainerSchema = z.object({
  /** The engine socket it was stopped through. */
  socket: z.string().min(1),
  id: z.string().min(1),
  name: z.string(),
});
export type ParkedContainer = z.infer<typeof ParkedContainerSchema>;

const ParkedSchema = z.array(ParkedContainerSchema);

const parkedContainersKey = (owner: string): string => `parked_containers.${owner}`;

/**
 * The containers stopped for an owner (a batch's id, or `copy.<id>` for a copy the app runtime made) and not
 * started since, newest first as the engine listed them; what is stored and does not parse counts as none.
 */
export function parkedContainers(db: DbReader, owner: string): ParkedContainer[] {
  const parsed = ParkedSchema.safeParse(getAppSetting(db, parkedContainersKey(owner)));
  return parsed.success ? parsed.data : [];
}

/** Keeps only `left` in the owner's record; none left drops it. */
export function keepParked(
  write: WriteContext,
  owner: string,
  left: readonly ParkedContainer[],
): void {
  if (left.length === 0) deleteAppSetting(write, parkedContainersKey(owner));
  else setAppSetting(write, parkedContainersKey(owner), [...left]);
}

export const ContainerStart = { Started: 'started', Gone: 'gone' } as const;
export type ContainerStart = (typeof ContainerStart)[keyof typeof ContainerStart];

/** The engine, as parking and waking a copy's containers reach it. */
export interface ParkEngine {
  list: ContainerEngine['list'];
  stop: ContainerEngine['stop'];
  /** Starts a stopped container; one already running counts as started. Throws when it can't. */
  start(container: ParkedContainer): Promise<ContainerStart>;
  /** Whether the container's health check has not settled yet; false for one with none, or gone. */
  starting(container: ParkedContainer): Promise<boolean>;
}

const START_TIMEOUT_MS = 30_000;
const HEALTH_STARTING = 'starting';
const HealthSchema = z.object({
  State: z.object({ Health: z.object({ Status: z.string() }).nullish() }),
});

/** The engines behind the sockets `sockets` names at each call. */
export function socketParkEngine(sockets: () => readonly string[]): ParkEngine {
  return {
    list: (options) => socketEngine(sockets()).list(options),
    stop: (container) => socketEngine(sockets()).stop(container),
    async start(container) {
      const { status } = await engineCall(
        container.socket,
        'POST',
        `/containers/${encodeURIComponent(container.id)}/start`,
        START_TIMEOUT_MS,
      );
      if (status === 404) return ContainerStart.Gone;
      // 304: already running.
      if (status !== 204 && status !== 304)
        throw new ContainerEngineError(`start answered ${String(status)}`);
      return ContainerStart.Started;
    },
    async starting(container) {
      const { status, bytes } = await engineCall(
        container.socket,
        'GET',
        inspectPath(container.id),
        LIST_TIMEOUT_MS,
      );
      if (status === 404) return false;
      if (status !== 200) throw new ContainerEngineError(`inspect answered ${String(status)}`);
      // The engine's JSON is parsed by the schema.
      const body = HealthSchema.parse(JSON.parse(bytes.toString('utf8')) as unknown);
      return body.State.Health?.Status === HEALTH_STARTING;
    },
  };
}
