import { copyContainers, isEqualOrUnder, realOrSelf, type ParkEngine } from '../sandbox';

// A static reading of a start can miss a command that takes over the builder's own compose stack. This looks at
// the engine instead, by place: it records every container started from the project's own folder and, after the
// start, says whether a stack of the builder's now runs from the copy.

export type ContainerLister = Pick<ParkEngine, 'list'>;

type Listed = Awaited<ReturnType<ContainerLister['list']>>['containers'][number];

interface Seen {
  readonly project: string;
}

export interface TakeoverWatch {
  /** Records the running containers of every stack started from the project's folder. */
  before(): Promise<void>;
  /** The stack a start took over, or null: a container of a recorded stack now runs from the copy, or the engine can't be read. */
  after(folder: string): Promise<string | null>;
}

/** Watches the stacks started from `roots` (the project's folder as written and by real path) through `engine`. */
export function watchStacks(
  engine: ContainerLister | undefined,
  roots: readonly string[],
): TakeoverWatch {
  let known: readonly Seen[] = [];
  /** The running containers; null when the engine can't be read, which says nothing of any stack. */
  const read = async (): Promise<readonly Listed[] | null> => {
    if (engine === undefined) return null;
    try {
      return (await engine.list()).containers;
    } catch {
      return null;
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
      known = mine((await read()) ?? []).map((container) => ({
        project: (container.composeProject ?? '').toLowerCase(),
      }));
    },
    async after(folder) {
      const listed = await read();
      if (listed === null) return null;
      // A stack of the builder's that is gone is no takeover by itself (they may have stopped it, or it may have
      // crashed): it is one when the copy now runs a container of that project, recreated or not.
      const watched = new Set(known.map((was) => was.project));
      const copy = [folder, realOrSelf(folder)];
      for (const mounted of copyContainers(listed, copy, []))
        if (watched.has((mounted.composeProject ?? '').toLowerCase()))
          return (mounted.composeProject ?? '').toLowerCase();
      return null;
    },
  };
}
