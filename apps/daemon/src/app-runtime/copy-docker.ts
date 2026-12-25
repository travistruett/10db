import { STANDING_UNKNOWN, type CopyJournal } from '../delivery';
import { copyContainers, realOrSelf, type ListedContainer, type ParkEngine } from '../sandbox';

// Whether a copy's teardown command may reach Docker. A proof's start can take over a compose stack that was there
// before it, or reuse one without recreating it, and the project's teardown would then remove that stack and its
// data. What stood before the copy's first command is noted on its journal, so every way a copy is retired, the
// next daemon's sweep included, reads the same answer.

type Lister = Pick<ParkEngine, 'list'>;

/** What stood before a copy's first command, or that it could not be read. */
export type Standing = NonNullable<CopyJournal['standing']>;

/** What a copy's teardown command may do with Docker. */
export type CopyDocker =
  | { readonly kind: 'own' }
  /** Nothing proves the copy has a container of its own: the command runs without Docker. */
  | { readonly kind: 'withheld' }
  /** A stack that stood before the copy now runs from it: the command is not run. */
  | { readonly kind: 'taken'; readonly project: string };

const named = (container: ListedContainer): string | null =>
  container.composeProject?.toLowerCase() ?? null;

/** Every container, stopped ones included; null when no engine answers or one of them fails. */
async function everyContainer(engine: Lister | undefined): Promise<ListedContainer[] | null> {
  if (engine === undefined) return null;
  try {
    const { containers, failed, noEngine } = await engine.list({ stopped: true });
    return failed.length > 0 || noEngine === true ? null : [...containers];
  } catch {
    return null;
  }
}

const projectsOf = (containers: readonly ListedContainer[]): string[] => [
  ...new Set(containers.map(named).filter((project) => project !== null)),
];

/** What stands now, before the copy has run anything. */
export async function standingContainers(engine: Lister | undefined): Promise<Standing> {
  const all = await everyContainer(engine);
  return all === null
    ? STANDING_UNKNOWN
    : { containers: all.map((container) => container.id), projects: projectsOf(all) };
}

/** `standing` with the stacks that came up outside `folder` while the copy's setup ran. */
export async function stillStanding(
  engine: Lister | undefined,
  standing: Standing,
  folder: string,
): Promise<Standing> {
  if (standing === STANDING_UNKNOWN) return standing;
  const all = await everyContainer(engine);
  if (all === null) return STANDING_UNKNOWN;
  const inCopy = new Set(copyContainers(all, [folder, realOrSelf(folder)], []));
  const outside = projectsOf(all.filter((container) => !inCopy.has(container)));
  return { ...standing, projects: [...new Set([...standing.projects, ...outside])] };
}

/** What the teardown of the journalled copy may do with Docker, as the engine is now. */
export async function copyDocker(
  engine: Lister | undefined,
  journal: Pick<CopyJournal, 'path' | 'standing'>,
): Promise<CopyDocker> {
  const { path, standing } = journal;
  if (standing === null) return { kind: 'own' };
  if (standing === STANDING_UNKNOWN) return { kind: 'withheld' };
  const all = await everyContainer(engine);
  if (all === null) return { kind: 'withheld' };
  const inCopy = copyContainers(all, [path, realOrSelf(path)], []);
  const taken = projectsOf(inCopy).find((project) => standing.projects.includes(project));
  if (taken !== undefined) return { kind: 'taken', project: taken };
  const nothingStood = standing.containers.length === 0 && standing.projects.length === 0;
  if (nothingStood || inCopy.length > 0) return { kind: 'own' };
  // A plain `docker run` names no folder: one that was not there before is the copy's.
  return all.some(
    (container) => named(container) === null && !standing.containers.includes(container.id),
  )
    ? { kind: 'own' }
    : { kind: 'withheld' };
}
