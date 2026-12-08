import { copyContainers, isEqualOrUnder, realOrSelf, type ParkEngine } from '../sandbox';

// A static reading of a start can miss a command that takes over the builder's own compose stack. This looks at
// the engine instead, by place: it records every container started from the project's own folder and, after the
// start, says whether one was recreated or is gone, or whether a stack of the builder's now runs from the copy.

export type ContainerLister = Pick<ParkEngine, 'list'>;

type Listed = Awaited<ReturnType<ContainerLister['list']>>['containers'][number];

interface Seen {
  readonly id: string;
  readonly project: string;
}

export interface TakeoverWatch {
  /** Records the running containers of every stack started from the project's folder. */
  before(): Promise<void>;
  /** The stack a start took over, or null: one of the recorded containers recreated or gone, or one now mounting the copy. */
  after(folder: string): Promise<string | null>;
}

/** Watches the stacks started from `roots` (the project's folder as written and by real path) through `engine`. */
export function watchStacks(
  engine: ContainerLister | undefined,
  roots: readonly string[],
): TakeoverWatch {
  let known: readonly Seen[] = [];
  const read = async (): Promise<readonly Listed[]> => {
    if (engine === undefined) return [];
    try {
      return (await engine.list()).containers;
    } catch {
      return [];
    }
  };
  const all = [...new Set([...roots, ...roots.map(realOrSelf)])];
  const mine = (list: readonly Listed[]): Listed[] =>
    list.filter(
      (container) =>
        container.composeDir !== null &&
        container.composeProject !== null &&
        all.some((root) => isEqualOrUnder(container.composeDir ?? '', root)),
    );
  return {
    async before() {
      known = mine(await read()).map((container) => ({
        id: container.id,
        project: (container.composeProject ?? '').toLowerCase(),
      }));
    },
    async after(folder) {
      const listed = await read();
      const ids = new Set(listed.map((container) => container.id));
      // A recreated container has a new id, so the old one is gone either way.
      for (const was of known) if (!ids.has(was.id)) return was.project;
      const watched = new Set(known.map((was) => was.project));
      const copy = [folder, realOrSelf(folder)];
      for (const mounted of copyContainers(listed, copy, []))
        if (watched.has((mounted.composeProject ?? '').toLowerCase()))
          return (mounted.composeProject ?? '').toLowerCase();
      return null;
    },
  };
}
