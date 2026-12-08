import { copyContainers, realOrSelf, type ParkEngine } from '../sandbox';

// A static reading of a start can miss a command that takes over the builder's own compose stack. This looks at
// the engine instead: it records the containers of the stacks Notice found, and after a start says whether one was
// recreated, or whether one of those stacks now runs from the copy's folder.

export type ContainerLister = Pick<ParkEngine, 'list'>;

interface Seen {
  readonly id: string;
  readonly name: string;
  readonly project: string;
}

export interface TakeoverWatch {
  /** Records the running containers of the watched stacks. */
  before(): Promise<void>;
  /** The stack a start took over, or null: a watched container recreated, or one now mounting the copy's folder. */
  after(folder: string): Promise<string | null>;
}

/** Watches the stacks named `projects` through `engine`; with none named, or no engine, it sees nothing. */
export function watchStacks(
  engine: ContainerLister | undefined,
  projects: readonly string[],
): TakeoverWatch {
  let known: readonly Seen[] = [];
  const read = async (): Promise<Awaited<ReturnType<ContainerLister['list']>>['containers']> => {
    if (engine === undefined || projects.length === 0) return [];
    try {
      return (await engine.list()).containers;
    } catch {
      return [];
    }
  };
  const ofWatched = <T extends { readonly composeProject: string | null }>(
    list: readonly T[],
  ): T[] =>
    list.filter(
      (container) =>
        container.composeProject !== null && projects.includes(container.composeProject),
    );
  return {
    async before() {
      known = ofWatched(await read()).map((container) => ({
        id: container.id,
        name: container.names[0] ?? container.id,
        project: container.composeProject ?? '',
      }));
    },
    async after(folder) {
      const now = ofWatched(await read());
      const roots = [folder, realOrSelf(folder)];
      for (const mounted of copyContainers(now, roots, [])) return mounted.composeProject;
      for (const was of known) {
        const same = now.find(
          (container) =>
            container.composeProject === was.project &&
            (container.names[0] ?? container.id) === was.name,
        );
        if (same !== undefined && same.id !== was.id) return was.project;
      }
      return null;
    },
  };
}
