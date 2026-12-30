import { statSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import type { ProjectId } from '@10db/contracts';
import { getNotesFolder, listNotesFolders, type DbReader } from '@10db/db';
import { realPathOf } from '../guard';
import {
  closedNotesPart,
  expandHome,
  isEqualOrUnder,
  isSandboxPath,
  protectedReads,
} from '../sandbox';

// The folder a project names for its notes (Settings › General): the one place outside its checkout that a
// session without Full access writes. It is checked when it is saved and again as each session starts, since
// a link in it, or a project added later, can change what it reaches.

/** Where no notes folder may be, hold or lie. */
export interface NotesFolderPlaces {
  readonly home: string;
  readonly checkouts: readonly string[];
  readonly worktreeRoot: string;
  readonly dataDir: string;
  readonly sandboxRoots: readonly string[];
  /** The agents' own config folders, wherever the login shell keeps them. */
  readonly configDirs: readonly string[];
}

/** The real path a session may write, or why the folder can't be one, as a sentence for the builder. */
export type NotesFolderCheck =
  | { readonly folder: string; readonly why?: never }
  | { readonly folder?: never; readonly why: string };

function readings(path: string): string[] {
  try {
    return [resolve(path), realPathOf(path)];
  } catch {
    return [resolve(path)];
  }
}

export function checkNotesFolder(named: string, places: NotesFolderPlaces): NotesFolderCheck {
  const path = expandHome(named, places.home);
  if (!isAbsolute(path)) return { why: `${named} is not a full path. Start it with / or ~/.` };
  let real: string;
  try {
    real = realPathOf(path);
    if (!statSync(real).isDirectory()) return { why: `${named} is not a folder.` };
  } catch {
    return { why: `${named} doesn't exist or can't be read. Make the folder first.` };
  }
  if (!isSandboxPath(real))
    return { why: `${named} can't be opened in a sandbox. Use a path without * ? [ ] { } or \\.` };
  const spelled = [resolve(path), real];
  if (readings(places.home).some((home) => spelled.some((p) => isEqualOrUnder(home, p))))
    return { why: `${named} is or holds your home folder. Name a folder inside it.` };
  const closed = [
    ...places.checkouts.map((at) => ({ at, what: "a project's folder" })),
    { at: places.worktreeRoot, what: "10db's worktrees" },
    { at: places.dataDir, what: "10db's data" },
    ...places.sandboxRoots.map((at) => ({ at, what: "10db's sandbox files" })),
    { at: join(places.home, '.10db'), what: "10db's own files" },
    ...protectedReads(places).map((at) => ({ at, what: 'files a session may never read' })),
  ];
  const overlap = closed.find(({ at }) =>
    readings(at).some((other) =>
      spelled.some((p) => isEqualOrUnder(p, other) || isEqualOrUnder(other, p)),
    ),
  );
  if (overlap !== undefined)
    return { why: `${named} is, holds or is inside ${overlap.what} (${overlap.at}).` };
  // The edit rule refuses these names anywhere in a path, and a command could write what such a folder holds.
  const inside = spelled.map(closedNotesPart).find((name) => name !== null);
  return inside === undefined
    ? { folder: real }
    : {
        why: `${named} is inside a ${inside} folder, which a session may not write. Name a folder outside it.`,
      };
}

/** What the folder the project names for its notes comes to now (`checkNotesFolder`); null when it names none. */
export function projectNotesFolder(
  db: DbReader,
  projectId: ProjectId,
  places: NotesFolderPlaces,
): NotesFolderCheck | null {
  const named = getNotesFolder(db, projectId);
  return named === null ? null : checkNotesFolder(named, places);
}

/** Every project's notes folder as a path: ground a session writes, so nothing outside the sandbox runs from it. */
export function notesFolderPaths(db: DbReader, home: string): string[] {
  return listNotesFolders(db)
    .map((named) => expandHome(named, home))
    .filter((path) => isAbsolute(path));
}
